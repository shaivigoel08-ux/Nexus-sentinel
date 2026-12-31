"""Stage 2B.4 tests: non-destructive legacy connection classification, idempotency, rollback, and scale."""

from __future__ import annotations

from contextlib import contextmanager
from unittest.mock import patch

import pytest
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.models.sentinel import (
    NetworkConnection,
    NetworkNode,
    NetworkZone,
    SecurityIncident,
    SegmentationPolicy,
    TelemetryEvent,
    ThreatDetection,
)
from app.twin.classification import classify_connections


@contextmanager
def count_queries(engine):
    counts = {"queries": 0}

    def before(_conn, _cursor, _stmt, _params, _ctx, _exec):
        counts["queries"] += 1

    event.listen(engine, "before_cursor_execute", before)
    try:
        yield counts
    finally:
        event.remove(engine, "before_cursor_execute", before)


def _setup_classification_db(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'classify.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, expire_on_commit=False)
    db = Sess()

    z_wf = NetworkZone(code="workforce", name="WF", security_level=1, cidr_block="10.50.0.0/16", isolation_policy="workforce_egress", description="wf")
    z_srv = NetworkZone(code="core-services", name="SRV", security_level=4, cidr_block="10.30.0.0/20", isolation_policy="zero_trust_mesh", description="srv")
    z_db = NetworkZone(code="data-vault", name="DB", security_level=5, cidr_block="10.40.0.0/20", isolation_policy="restricted_vault", description="db")
    z_dmz = NetworkZone(code="perimeter", name="DMZ", security_level=2, cidr_block="10.10.0.0/20", isolation_policy="dmz_filtered", description="dmz")
    db.add_all([z_wf, z_srv, z_db, z_dmz])
    db.flush()

    pol_allow = SegmentationPolicy(
        rule_uid="POL-WF-SRV", name="Allow WF->SRV", source_zone_id=z_wf.id, target_zone_id=z_srv.id,
        action="allow", allowed_protocols=["HTTPS"], allowed_ports=[443], min_trust_level="internal", priority=10,
    )
    pol_rest = SegmentationPolicy(
        rule_uid="POL-DMZ-SRV", name="Restrict DMZ->SRV", source_zone_id=z_dmz.id, target_zone_id=z_srv.id,
        action="restrict", allowed_protocols=["HTTPS"], allowed_ports=[443], min_trust_level="dmz", priority=10,
    )
    pol_deny = SegmentationPolicy(
        rule_uid="POL-WF-DB", name="Deny WF->DB", source_zone_id=z_wf.id, target_zone_id=z_db.id,
        action="deny", priority=10,
    )
    db.add_all([pol_allow, pol_rest, pol_deny])
    db.flush()
    return eng, db, (z_wf, z_srv, z_db, z_dmz), (pol_allow, pol_rest, pol_deny)


def test_classification_115_legacy_edges_and_preservation(tmp_path):
    eng, db, (z_wf, z_srv, z_db, z_dmz), _ = _setup_classification_db(tmp_path)
    try:
        # Create endpoints and databases to host 115 legacy endpoint->database connections
        epts = [
            NetworkNode(code=f"NS-EPT-{i:03d}", name=f"E{i}", node_type="endpoint", zone="workforce", zone_id=z_wf.id, synthetic_ip=f"10.50.0.{i+1}", tier=4)
            for i in range(23)
        ]
        dbs = [
            NetworkNode(code=f"NS-DB-{i:03d}", name=f"D{i}", node_type="database", zone="data-vault", zone_id=z_db.id, synthetic_ip=f"10.40.0.{i+1}", tier=3)
            for i in range(5)
        ]
        n_srv = NetworkNode(code="NS-SRV-001", name="S1", node_type="server", zone="core-services", zone_id=z_srv.id, synthetic_ip="10.30.0.10", tier=2)
        n_dmz = NetworkNode(code="NS-GW-001", name="G1", node_type="gateway", zone="perimeter", zone_id=z_dmz.id, synthetic_ip="10.10.1.10", tier=0)
        n_unz = NetworkNode(code="NS-SRV-002", name="Unzoned", node_type="server", zone="core-services", zone_id=None, synthetic_ip="10.30.0.11", tier=2)
        db.add_all([*epts, *dbs, n_srv, n_dmz, n_unz])
        db.flush()

        # 115 legacy endpoint->database edges
        legacy_conns = [
            NetworkConnection(
                source_id=e.id, target_id=d.id, active=True, direction="unidirectional",
                allowed_protocols=["HTTPS"], allowed_ports=[443], trust_level="internal",
                enforcement_state="unblocked",
            )
            for e in epts for d in dbs
        ]
        # 1 permitted, 1 restricted, 1 unclassified (missing zone)
        c_perm = NetworkConnection(
            source_id=epts[0].id, target_id=n_srv.id, active=True, direction="unidirectional",
            allowed_protocols=["HTTPS"], allowed_ports=[443], trust_level="internal",
        )
        c_rest = NetworkConnection(
            source_id=n_dmz.id, target_id=n_srv.id, active=True, direction="unidirectional",
            allowed_protocols=["HTTPS"], allowed_ports=[443], trust_level="dmz",
        )
        c_unclass = NetworkConnection(
            source_id=n_unz.id, target_id=n_srv.id, active=True, direction="unidirectional",
            allowed_protocols=["HTTPS"], allowed_ports=[443], trust_level="internal",
        )
        db.add_all([*legacy_conns, c_perm, c_rest, c_unclass])
        db.flush()

        # Attach telemetry, detection, and incident to verify they remain untouched
        ev = TelemetryEvent(
            event_uid="EVT-LEG-1", source_node_id=epts[0].id, destination_node_id=dbs[0].id,
            traffic_bytes=1000.0, connection_frequency=10.0, failed_connections=0.0, auth_failures=0.0,
            cpu_utilization=20.0, memory_utilization=30.0, packet_loss_pct=0.0, bytes_out_ratio=0.3,
        )
        db.add(ev)
        db.flush()
        det = ThreatDetection(
            detection_uid="DET-LEG-1", telemetry_event_id=ev.id, node_id=epts[0].id,
            model_name="m", model_version="1", anomaly_score=0.8, threshold=0.35, confidence=0.9,
            confidence_definition="c", is_anomaly=True, threat_category="cat", severity="HIGH",
            explanation="exp", classification_reason="r", feature_contributions={},
        )
        db.add(det)
        db.flush()
        inc = SecurityIncident(incident_uid="INC-LEG-1", title="T", node_id=epts[0].id, detection_id=det.id, severity="HIGH")
        db.add(inc)
        db.commit()

        pre_snapshot = [
            (c.id, c.source_id, c.target_id, c.direction, c.active, c.enforcement_state)
            for c in db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all()
        ]

        with count_queries(eng) as qc:
            summary = classify_connections(db, batch_size=500, commit=True)
        assert qc["queries"] <= 6
        assert summary.total_evaluated == 118
        assert summary.prohibited == 115
        assert summary.permitted == 1
        assert summary.restricted == 1
        assert summary.unclassified == 1
        assert summary.legacy_connections == 118

        # Preservation guarantees
        post_snapshot = [
            (c.id, c.source_id, c.target_id, c.direction, c.active, c.enforcement_state)
            for c in db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all()
        ]
        assert post_snapshot == pre_snapshot
        assert db.scalar(select(func.count(TelemetryEvent.id))) == 1
        assert db.scalar(select(func.count(ThreatDetection.id))) == 1
        assert db.scalar(select(func.count(SecurityIncident.id))) == 1

        # Idempotent second run (reevaluate=False skips already-evaluated rows)
        summary2 = classify_connections(db, batch_size=500, reevaluate=False, commit=True)
        assert summary2.total_evaluated == 0
        assert summary2.unchanged_connections == 118

        # Explicit reevaluation after policy change (allow WF->DB!)
        deny_pol = db.scalar(select(SegmentationPolicy).where(SegmentationPolicy.rule_uid == "POL-WF-DB"))
        deny_pol.action = "allow"
        deny_pol.allowed_protocols = ["HTTPS"]
        deny_pol.allowed_ports = [443]
        deny_pol.min_trust_level = "internal"
        db.commit()

        summary3 = classify_connections(db, batch_size=500, reevaluate=True, commit=True)
        assert summary3.permitted == 116
        assert summary3.prohibited == 0
    finally:
        db.close()
        eng.dispose()


def test_classification_batching_rollback_and_1000_scale(tmp_path):
    eng, db, (z_wf, z_srv, _, _), _ = _setup_classification_db(tmp_path)
    try:
        n1 = NetworkNode(code="NS-EPT-001", name="E1", node_type="endpoint", zone="workforce", zone_id=z_wf.id, synthetic_ip="10.50.0.10", tier=4)
        servers = [
            NetworkNode(code=f"NS-SRV-{i:03d}", name=f"S{i}", node_type="server", zone="core-services", zone_id=z_srv.id, synthetic_ip=f"10.30.{i//250}.{i%250+1}", tier=2)
            for i in range(1000)
        ]
        db.add_all([n1, *servers])
        db.flush()

        conns = [
            NetworkConnection(
                source_id=n1.id, target_id=s.id, active=True, direction="unidirectional",
                allowed_protocols=["HTTPS"], allowed_ports=[443], trust_level="internal",
            )
            for s in servers
        ]
        db.add_all(conns)
        db.commit()

        # Batch 1 (500) + Batch 2 (500)
        with count_queries(eng) as qc1:
            s1 = classify_connections(db, batch_size=500, commit=True)
        assert qc1["queries"] <= 6
        assert s1.total_evaluated == 500
        assert s1.permitted == 500

        s2 = classify_connections(db, batch_size=500, commit=True)
        assert s2.total_evaluated == 500
        assert s2.permitted == 500

        # Rollback safety when commit=True fails
        with patch.object(db, "commit", side_effect=RuntimeError("boom")):
            with pytest.raises(RuntimeError, match="boom"):
                classify_connections(db, batch_size=10, reevaluate=True, commit=True)
    finally:
        db.close()
        eng.dispose()
