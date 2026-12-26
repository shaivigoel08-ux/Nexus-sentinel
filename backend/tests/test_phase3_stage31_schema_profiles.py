"""Stage 3.1 tests: Telemetry schema extensions, migration 0005, behaviour profiles, and validation."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.ml.features import FEATURE_NAMES, build_feature_dict
from app.models.sentinel import NetworkNode, TelemetryDataset, TelemetryEvent
from app.telemetry_engine.profiles import (
    BehaviourProfile,
    ProfileValidationError,
    resolve_node_profile,
    validate_profile,
)
from app.telemetry_engine.validation import (
    GROUND_TRUTH_TELEMETRY_FIELDS,
    OBSERVABLE_TELEMETRY_FIELDS,
    TelemetryValidationError,
    assert_no_ground_truth_leakage,
    validate_asset_pair,
    validate_campaign_metadata,
    validate_protocol_port,
    validate_telemetry_record,
)


def _sqlite_fk_engine(db_path: Path):
    eng = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})

    @event.listens_for(eng, "connect")
    def _fk(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    return eng


def test_telemetry_schema_dataset_and_legacy_defaults(tmp_path):
    eng = _sqlite_fk_engine(tmp_path / "phase31_schema.db")
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng)

    with Sess() as sdb:
        node = NetworkNode(
            code="NS-SRV-901",
            name="Auth Server",
            node_type="server",
            criticality=4,
            exposure=0.5,
            synthetic_ip="10.30.0.10",
            service_roles=["auth-idp"],
        )
        sdb.add(node)
        sdb.flush()

        ds = TelemetryDataset(
            dataset_uid="DS-001",
            name="baseline-validation",
            generator_version="3.0.0",
            schema_version="3.1.0",
            seed=42,
            config={"count": 1},
            event_count=1,
            label_distribution={"normal": 1},
        )
        sdb.add(ds)
        sdb.flush()

        # Legacy-style event without Phase 3 optional columns
        legacy_ev = TelemetryEvent(
            event_uid="EVT-LEGACY-1",
            source_node_id=node.id,
            traffic_bytes=12000.0,
            connection_frequency=15.0,
            failed_connections=0.0,
            auth_failures=0.0,
            cpu_utilization=30.0,
            memory_utilization=40.0,
            packet_loss_pct=0.1,
            bytes_out_ratio=0.3,
        )
        # Phase 3 event linked to dataset and campaign
        p3_ev = TelemetryEvent(
            event_uid="EVT-P3-1",
            source_node_id=node.id,
            destination_node_id=node.id,
            traffic_bytes=55000.0,
            connection_frequency=42.0,
            failed_connections=3.0,
            auth_failures=8.0,
            cpu_utilization=65.0,
            memory_utilization=58.0,
            packet_loss_pct=0.4,
            bytes_out_ratio=0.45,
            protocol="HTTPS",
            destination_port=443,
            scenario_tag="credential_storm",
            synthetic_label="anomalous",
            campaign_uid="CMP-001",
            campaign_stage="credential_access",
            ground_truth_category="suspicious_auth_activity",
            is_policy_violation=True,
            dataset_uid="DS-001",
        )
        sdb.add_all([legacy_ev, p3_ev])
        sdb.commit()

        sdb.refresh(legacy_ev)
        sdb.refresh(p3_ev)
        assert legacy_ev.destination_port is None
        assert legacy_ev.campaign_uid is None
        assert legacy_ev.is_policy_violation is False
        assert legacy_ev.dataset_uid is None
        assert p3_ev.destination_port == 443
        assert p3_ev.campaign_uid == "CMP-001"
        assert p3_ev.is_policy_violation is True

        # Deleting dataset sets dataset_uid to NULL rather than deleting telemetry
        sdb.delete(ds)
        sdb.commit()
        sdb.refresh(p3_ev)
        assert p3_ev.dataset_uid is None

    eng.dispose()


def test_phase31_migration_0005_upgrade_and_downgrade(tmp_path):
    db_file = tmp_path / "mig_0005.db"
    db_url = f"sqlite:///{db_file}"
    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    with patch("app.core.config.settings.database_url", db_url):
        command.upgrade(cfg, "e5f8b23d4c14")

        eng = _sqlite_fk_engine(db_file)
        with eng.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO network_nodes "
                    "(code, name, node_type, status, zone, criticality, exposure, synthetic_ip, risk_score, tier, owner, service_roles, lifecycle_status, created_at, updated_at) "
                    "VALUES ('NS-TST-1', 'Test', 'server', 'healthy', 'core-services', 3, 0.5, '10.30.0.5', 5.0, 2, 'ops', '[]', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                )
            )
            node_id = conn.execute(text("SELECT id FROM network_nodes WHERE code='NS-TST-1'")).scalar_one()
            conn.execute(
                text(
                    "INSERT INTO telemetry_events "
                    "(event_uid, timestamp, source_node_id, traffic_bytes, connection_frequency, failed_connections, auth_failures, cpu_utilization, memory_utilization, packet_loss_pct, bytes_out_ratio, duration_ms, protocol, scenario_tag, synthetic_label) "
                    "VALUES ('EVT-PRE-0005', CURRENT_TIMESTAMP, :nid, 1000.0, 10.0, 0.0, 0.0, 20.0, 30.0, 0.1, 0.25, 100.0, 'HTTPS', 'normal', 'normal')"
                ),
                {"nid": node_id},
            )
        eng.dispose()

        command.upgrade(cfg, "f7a9c31e5d20")
        eng = _sqlite_fk_engine(db_file)
        insp = inspect(eng)
        assert "telemetry_datasets" in insp.get_table_names()
        cols = {c["name"] for c in insp.get_columns("telemetry_events")}
        for expected in (
            "destination_port",
            "campaign_uid",
            "campaign_stage",
            "ground_truth_category",
            "is_policy_violation",
            "dataset_uid",
        ):
            assert expected in cols
        with eng.connect() as conn:
            preserved = conn.execute(
                text("SELECT is_policy_violation FROM telemetry_events WHERE event_uid='EVT-PRE-0005'")
            ).scalar_one()
            assert preserved in (0, False)
        eng.dispose()

        command.downgrade(cfg, "e5f8b23d4c14")
        eng = _sqlite_fk_engine(db_file)
        insp = inspect(eng)
        assert "telemetry_datasets" not in insp.get_table_names()
        cols_after = {c["name"] for c in insp.get_columns("telemetry_events")}
        assert "campaign_uid" not in cols_after
        assert "destination_port" not in cols_after
        with eng.connect() as conn:
            cnt = conn.execute(
                text("SELECT COUNT(*) FROM telemetry_events WHERE event_uid='EVT-PRE-0005'")
            ).scalar_one()
            assert cnt == 1
        eng.dispose()


def test_behaviour_profile_resolution_and_validation():
    auth_node = NetworkNode(
        id=1,
        code="NS-SRV-001",
        name="IdP",
        node_type="server",
        service_roles=["auth-idp", "ldap"],
    )
    db_node = NetworkNode(
        id=2,
        code="NS-DB-001",
        name="PG Vault",
        node_type="database",
        service_roles=["postgresql-primary"],
    )

    p1 = resolve_node_profile(auth_node, department_code="DEPT-IAM", zone_code="core-services")
    p2 = resolve_node_profile(auth_node, department_code="DEPT-IAM", zone_code="core-services")
    assert p1 == p2
    assert p1.service_role == "auth-idp"
    assert "LDAP" in p1.protocol_affinities
    assert 389 in p1.port_affinities

    pdb = resolve_node_profile(db_node, department_code="DEPT-FIN", zone_code="data-vault")
    assert pdb.protocol_affinities == ("PostgreSQL", "gRPC")
    assert 5432 in pdb.port_affinities

    # Invalid profile checks
    bad_port = replace(p1, port_affinities=(0,))
    with pytest.raises(ProfileValidationError):
        validate_profile(bad_port)

    bad_zone = replace(p1, zone_code="unknown-zone")
    with pytest.raises(ProfileValidationError):
        validate_profile(bad_zone)


def test_validation_rules_and_zero_ground_truth_leakage():
    src = NetworkNode(id=10, code="NS-EPT-001", name="Workstation", node_type="endpoint")
    dst = NetworkNode(id=20, code="NS-SRV-003", name="Server", node_type="server")

    validate_asset_pair(src, dst, require_destination=True, allow_self_loop=False)
    with pytest.raises(TelemetryValidationError):
        validate_asset_pair(src, src, require_destination=True, allow_self_loop=False)

    assert validate_protocol_port("PostgreSQL", 5432) == ("PostgreSQL", 5432)
    assert validate_protocol_port("HTTPS", None, allow_none_port=True) == ("HTTPS", None)
    with pytest.raises(TelemetryValidationError):
        validate_protocol_port("PostgreSQL", 22, strict_affinity=True)
    with pytest.raises(TelemetryValidationError):
        validate_protocol_port("TELNET", 23)

    assert validate_campaign_metadata("CMP-1", "lateral_movement") == ("CMP-1", "lateral_movement")
    with pytest.raises(TelemetryValidationError):
        validate_campaign_metadata(None, "lateral_movement")
    with pytest.raises(TelemetryValidationError):
        validate_campaign_metadata("CMP-1", "invalid_stage")

    # Strict separation between observable ML features and ground-truth metadata
    assert set(FEATURE_NAMES).isdisjoint(GROUND_TRUTH_TELEMETRY_FIELDS)
    assert set(FEATURE_NAMES).issubset(OBSERVABLE_TELEMETRY_FIELDS)

    ev = TelemetryEvent(
        event_uid="EVT-CHK-1",
        source_node_id=10,
        destination_node_id=20,
        traffic_bytes=20000.0,
        connection_frequency=25.0,
        failed_connections=2.0,
        auth_failures=5.0,
        cpu_utilization=45.0,
        memory_utilization=50.0,
        packet_loss_pct=0.2,
        bytes_out_ratio=0.35,
        protocol="HTTPS",
        destination_port=443,
        scenario_tag="credential_storm",
        synthetic_label="anomalous",
        campaign_uid="CMP-99",
        campaign_stage="credential_access",
        ground_truth_category="suspicious_auth_activity",
        is_policy_violation=True,
        dataset_uid="DS-99",
    )
    ml_features = validate_telemetry_record(ev, source=src, destination=dst, strict_protocol_port=True)
    assert set(ml_features.keys()) == set(FEATURE_NAMES)
    assert set(build_feature_dict(ev).keys()) == set(FEATURE_NAMES)

    leaked = dict(ml_features)
    leaked["campaign_uid"] = "CMP-99"
    with pytest.raises(TelemetryValidationError):
        assert_no_ground_truth_leakage(leaked)
