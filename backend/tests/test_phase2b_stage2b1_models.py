"""Stage 2B.1 tests: SegmentationPolicy ORM, NetworkConnection extensions, and migration 0004."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.models.sentinel import NetworkConnection, NetworkNode, NetworkZone, SegmentationPolicy


def test_segmentation_policy_model_constraints_and_ordering(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'seg_models.db'}", connect_args={"check_same_thread": False})

    @event.listens_for(eng, "connect")
    def _fk(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng)

    with Sess() as sdb:
        z_src = NetworkZone(
            code="workforce",
            name="Workforce",
            security_level=1,
            cidr_block="10.50.0.0/16",
            isolation_policy="workforce_egress",
            description="Workforce zone",
        )
        z_dst = NetworkZone(
            code="data-vault",
            name="Data Vault",
            security_level=5,
            cidr_block="10.40.0.0/20",
            isolation_policy="restricted_vault",
            description="Vault zone",
        )
        sdb.add_all([z_src, z_dst])
        sdb.flush()

        p_low = SegmentationPolicy(
            rule_uid="POL-200",
            name="Default deny",
            source_zone_id=z_src.id,
            target_zone_id=z_dst.id,
            action="deny",
            allowed_protocols=[],
            allowed_ports=[],
            min_trust_level="privileged",
            priority=200,
        )
        p_high = SegmentationPolicy(
            rule_uid="POL-010",
            name="Explicit exception",
            source_zone_id=z_src.id,
            target_zone_id=z_dst.id,
            action="restrict",
            allowed_protocols=["PostgreSQL"],
            allowed_ports=[5432],
            min_trust_level="privileged",
            priority=10,
        )
        sdb.add_all([p_low, p_high])
        sdb.commit()

        ordered = list(
            sdb.scalars(
                select(SegmentationPolicy)
                .where(SegmentationPolicy.source_zone_id == z_src.id, SegmentationPolicy.target_zone_id == z_dst.id)
                .order_by(SegmentationPolicy.priority.asc(), SegmentationPolicy.id.asc())
            ).all()
        )
        assert [p.rule_uid for p in ordered] == ["POL-010", "POL-200"]

        # Duplicate zone pair + priority must fail unique constraint
        sdb.add(
            SegmentationPolicy(
                rule_uid="POL-DUP",
                name="Duplicate",
                source_zone_id=z_src.id,
                target_zone_id=z_dst.id,
                action="deny",
                priority=200,
            )
        )
        with pytest.raises(IntegrityError):
            sdb.commit()
        sdb.rollback()

        # Invalid action must fail check constraint
        sdb.add(
            SegmentationPolicy(
                rule_uid="POL-BAD-ACT",
                name="Bad action",
                source_zone_id=z_src.id,
                target_zone_id=z_dst.id,
                action="invalid_action",
                priority=300,
            )
        )
        with pytest.raises(IntegrityError):
            sdb.commit()
        sdb.rollback()

        # Prohibited but unblocked connection representation
        n1 = NetworkNode(code="NS-EPT-001", name="E1", node_type="endpoint", synthetic_ip="10.50.0.10", tier=4)
        n2 = NetworkNode(code="NS-DB-001", name="D1", node_type="database", synthetic_ip="10.40.0.10", tier=3)
        sdb.add_all([n1, n2])
        sdb.flush()

        conn = NetworkConnection(
            source_id=n1.id,
            target_id=n2.id,
            active=True,
            policy_status="prohibited",
            policy_rule_id=p_low.id,
            is_legacy=True,
            enforcement_state="unblocked",
        )
        sdb.add(conn)
        sdb.commit()
        sdb.refresh(conn)
        assert conn.active is True
        assert conn.policy_status == "prohibited"
        assert conn.enforcement_state == "unblocked"
        assert conn.is_legacy is True
        assert conn.policy_rule.rule_uid == "POL-200"

        # Default connection values
        n3 = NetworkNode(code="NS-SRV-001", name="S1", node_type="server", synthetic_ip="10.30.0.10", tier=2)
        sdb.add(n3)
        sdb.flush()
        default_conn = NetworkConnection(source_id=n1.id, target_id=n3.id)
        sdb.add(default_conn)
        sdb.commit()
        sdb.refresh(default_conn)
        assert default_conn.policy_status == "unclassified"
        assert default_conn.enforcement_state == "unblocked"
        assert default_conn.is_legacy is False
        assert default_conn.active is True
    eng.dispose()


def test_phase2b1_migration_upgrade_and_downgrade_preserves_phase2a(tmp_path):
    backend_dir = Path(__file__).resolve().parents[1]
    db_url = f"sqlite:///{tmp_path / 'mig2b1.db'}"
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))

    with patch("app.core.config.Settings.effective_database_url", new=db_url):
        command.upgrade(cfg, "d4e7a91c2b03")
        eng = create_engine(db_url)
        with eng.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO network_nodes (code, name, node_type, status, zone, criticality, exposure, synthetic_ip, risk_score, tier, service_roles, lifecycle_status, created_at, updated_at) "
                    "VALUES ('NS-EPT-001', 'E1', 'endpoint', 'healthy', 'workforce', 2, 0.4, '10.50.0.10', 5.0, 4, '[]', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP), "
                    "('NS-DB-001', 'D1', 'database', 'healthy', 'data-vault', 5, 0.35, '10.40.0.10', 5.0, 3, '[]', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO network_connections (source_id, target_id, link_type, bandwidth_mbps, latency_ms, active, allowed_protocols, allowed_ports, direction, purpose, trust_level, created_at) "
                    "VALUES (1, 2, 'service', 1000, 2.0, 1, '[]', '[]', 'bidirectional', 'service_traffic', 'internal', CURRENT_TIMESTAMP)"
                )
            )
        eng.dispose()

        command.upgrade(cfg, "head")
        eng = create_engine(db_url)
        insp = inspect(eng)
        assert "segmentation_policies" in insp.get_table_names()
        conn_cols = {c["name"] for c in insp.get_columns("network_connections")}
        assert {
            "policy_status",
            "policy_rule_id",
            "violation_reason",
            "is_legacy",
            "evaluated_at",
            "enforcement_state",
        }.issubset(conn_cols)
        Sess = sessionmaker(bind=eng)
        with Sess() as sdb:
            row = sdb.scalar(select(NetworkConnection))
            assert row is not None
            assert row.active is True
            assert row.policy_status == "unclassified"
            assert row.enforcement_state == "unblocked"
        eng.dispose()

        command.downgrade(cfg, "d4e7a91c2b03")
        eng = create_engine(db_url)
        insp = inspect(eng)
        assert "segmentation_policies" not in insp.get_table_names()
        conn_cols_after = {c["name"] for c in insp.get_columns("network_connections")}
        assert "policy_status" not in conn_cols_after
        assert "enforcement_state" not in conn_cols_after
        eng.dispose()
