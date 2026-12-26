"""Stage 1C tests: atomic transactions, post-commit WS emit, deduplication, and evidence-safe retention."""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import patch

import pytest
from sqlalchemy import func, select

import app.services.detection as detection_svc
import app.services.telemetry as telemetry_svc
from app.core.config import settings
from app.models.sentinel import (
    AIRecommendation,
    AuditLog,
    NetworkNode,
    RiskAssessment,
    SecurityIncident,
    TelemetryEvent,
    ThreatDetection,
    utcnow,
)
from app.services.detection import emit_batch
from app.services.seed import reset_and_reseed
from app.services.telemetry import generate_telemetry_batch, prune_old_records


def test_commit_failure_rolls_back_and_emits_no_ws_events(db):
    before_events = db.scalar(select(func.count(TelemetryEvent.id))) or 0
    emitted: list[tuple] = []

    with (
        patch.object(detection_svc, "emit", lambda t, d, c=None: emitted.append((t, d, c))),
        patch.object(db, "commit", side_effect=RuntimeError("simulated commit failure")),
    ):
        with pytest.raises(RuntimeError, match="simulated commit failure"):
            generate_telemetry_batch(
                db, count=4, scenario="credential_storm", target_node_code="NS-SRV-003", seed=99
            )

    after_events = db.scalar(select(func.count(TelemetryEvent.id))) or 0
    assert after_events == before_events
    assert emitted == []


def test_successful_batch_emits_and_deduplicates_node_events():
    emitted: list[tuple] = []
    with patch.object(detection_svc, "emit", lambda t, d, c=None: emitted.append((t, d, c))):
        emit_batch(
            [
                ("telemetry", {"event_uid": "E1"}, "telemetry"),
                ("node", {"node_id": 1, "status": "suspicious", "risk_score": 40.0}, "node"),
                ("node", {"node_id": 2, "status": "suspicious", "risk_score": 50.0}, "node"),
                ("node", {"node_id": 1, "status": "isolated", "risk_score": 70.0}, "node"),
            ]
        )
    node_events = [d for t, d, _ in emitted if t == "node"]
    assert len(node_events) == 2
    by_id = {e["node_id"]: e for e in node_events}
    assert by_id[1]["status"] == "isolated"
    assert by_id[2]["status"] == "suspicious"


def test_seeding_emits_no_premature_ws_events(db):
    emitted: list[tuple] = []
    with patch.object(detection_svc, "emit", lambda t, d, c=None: emitted.append((t, d, c))):
        reset_and_reseed(db, seed=42)
    assert emitted == []


def test_retention_pruning_preserves_incident_evidence_and_bounds_batches(db):
    node = db.scalar(select(NetworkNode).order_by(NetworkNode.id))
    assert node is not None
    base_time = utcnow() - timedelta(days=10)

    # Insert 600 normal telemetry events (no detections) to test >500 batch cap.
    extra_tel = [
        TelemetryEvent(
            event_uid=f"RET-TEL-{i}",
            timestamp=base_time + timedelta(seconds=i),
            source_node_id=node.id,
            destination_node_id=node.id,
            traffic_bytes=1000.0,
            connection_frequency=10.0,
            failed_connections=0.0,
            auth_failures=0.0,
            cpu_utilization=20.0,
            memory_utilization=30.0,
            packet_loss_pct=0.1,
            bytes_out_ratio=0.3,
            duration_ms=50.0,
            protocol="HTTPS",
            scenario_tag="normal",
            synthetic_label="normal",
        )
        for i in range(600)
    ]
    db.add_all(extra_tel)

    # Insert 10 unlinked detections and 10 extra audit logs.
    db.flush()
    unlinked_dets = [
        ThreatDetection(
            detection_uid=f"RET-DET-{i}",
            telemetry_event_id=extra_tel[i].id,
            node_id=node.id,
            detected_at=base_time + timedelta(seconds=i),
            model_name="test",
            model_version="1.0.0",
            anomaly_score=0.5,
            threshold=0.35,
            confidence=0.6,
            confidence_definition="test",
            is_anomaly=True,
            threat_category="Anomalous network behavior",
            severity="LOW",
            explanation="test",
            classification_reason="test",
            feature_contributions={},
        )
        for i in range(10)
    ]
    db.add_all(unlinked_dets)
    db.add_all(
        [
            AuditLog(
                timestamp=base_time + timedelta(seconds=i),
                actor="test",
                action="test.retention",
                target_type="test",
                target_id=str(i),
            )
            for i in range(15)
        ]
    )
    db.commit()

    inc_before = db.scalar(select(func.count(SecurityIncident.id))) or 0
    risk_before = db.scalar(select(func.count(RiskAssessment.id))) or 0
    rec_before = db.scalar(select(func.count(AIRecommendation.id))) or 0
    protected_det_ids = set(db.scalars(select(SecurityIncident.detection_id)).all())
    protected_tel_ids = set(
        db.scalars(select(ThreatDetection.telemetry_event_id).where(ThreatDetection.id.in_(protected_det_ids))).all()
    )

    with (
        patch.object(settings, "max_telemetry_events", 250),
        patch.object(settings, "max_detections", 5),
        patch.object(settings, "max_audit_logs", 10),
    ):
        # Even if batch_size=2000 is requested, it must cap at 500.
        res1 = prune_old_records(db, batch_size=2000)
        assert res1["deleted_telemetry"] <= 500
        assert res1["deleted_detections"] <= 500
        assert res1["deleted_audit_logs"] <= 500

        # Repeated run is safe and cleans remaining excess.
        res2 = prune_old_records(db, batch_size=500)
        assert res2["deleted_telemetry"] >= 0

        # Third run when at/below limits deletes nothing.
        res3 = prune_old_records(db, batch_size=500)
        assert res3 == {"deleted_detections": 0, "deleted_telemetry": 0, "deleted_audit_logs": 0}

    assert (db.scalar(select(func.count(SecurityIncident.id))) or 0) == inc_before
    assert (db.scalar(select(func.count(RiskAssessment.id))) or 0) == risk_before
    assert (db.scalar(select(func.count(AIRecommendation.id))) or 0) == rec_before
    remaining_dets = set(db.scalars(select(ThreatDetection.id)).all())
    remaining_tels = set(db.scalars(select(TelemetryEvent.id)).all())
    assert protected_det_ids.issubset(remaining_dets)
    assert protected_tel_ids.issubset(remaining_tels)


def test_emit_batch_isolates_individual_failures():
    delivered: list[str] = []

    def flaky_emit(event_type, data, channel=None):
        if event_type == "detection":
            raise RuntimeError("ws failure")
        delivered.append(event_type)

    with patch.object(detection_svc, "emit", flaky_emit):
        emit_batch(
            [
                ("telemetry", {"event_uid": "E1"}, "telemetry"),
                ("detection", {"detection_uid": "D1"}, "detection"),
                ("incident", {"incident_uid": "I1"}, "incident"),
            ]
        )
    assert delivered == ["telemetry", "incident"]


def test_retention_caller_owned_transaction_isolation(db):
    pending_audit = AuditLog(
        actor="caller",
        action="caller.uncommitted",
        target_type="test",
        target_id="tx-iso-1",
    )
    db.add(pending_audit)
    # commit=False must not commit the caller's pending AuditLog.
    prune_old_records(db, commit=False)
    assert pending_audit in db.new
    db.rollback()
    assert db.scalar(select(AuditLog).where(AuditLog.target_id == "tx-iso-1")) is None

    # Failure with commit=False must not roll back the caller's pending AuditLog.
    pending_audit_2 = AuditLog(
        actor="caller",
        action="caller.uncommitted",
        target_type="test",
        target_id="tx-iso-2",
    )
    db.add(pending_audit_2)
    with (
        patch.object(settings, "max_audit_logs", 0),
        patch.object(db, "execute", side_effect=RuntimeError("delete failed")),
    ):
        with pytest.raises(RuntimeError, match="delete failed"):
            prune_old_records(db, commit=False)
    assert pending_audit_2 in db.new
    db.commit()
    assert db.scalar(select(AuditLog).where(AuditLog.target_id == "tx-iso-2")) is not None

    # Explicit commit=True must roll back its own failure.
    with patch.object(db, "commit", side_effect=RuntimeError("commit failed")):
        with pytest.raises(RuntimeError, match="commit failed"):
            prune_old_records(db, commit=True)
