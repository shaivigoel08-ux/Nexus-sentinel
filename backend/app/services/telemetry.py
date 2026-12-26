"""Synthetic telemetry generation and ML evaluation integration."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import numpy as np
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.ml.classify import classify_detection
from app.ml.dataset import generate_event_features
from app.ml.detector import get_detector
from app.ml.features import build_feature_dict
from app.models.sentinel import AuditLog, NetworkNode, SecurityIncident, TelemetryEvent, ThreatDetection, utcnow
from app.services.detection import emit_batch, persist_detection_and_incident
from app.services.seed import PROTOCOLS, uid

SCENARIOS = {
    "normal",
    "credential_storm",
    "exfiltration_surge",
    "resource_hijack",
    "network_flood",
    "packet_loss_anomaly",
}


def generate_telemetry_batch(
    db: Session,
    count: int = 10,
    scenario: str = "normal",
    target_node_code: str | None = None,
    seed: int | None = None,
    simulation_session=None,
) -> dict[str, Any]:
    if scenario not in SCENARIOS:
        raise ValueError(f"Unsupported scenario: {scenario}")
    rng = np.random.default_rng(seed if seed is not None else 42)
    nodes = db.scalars(select(NetworkNode).order_by(NetworkNode.id)).all()
    if not nodes:
        raise ValueError("Network has not been seeded")

    target = next((n for n in nodes if n.code == target_node_code), None) if target_node_code else None
    if target_node_code and target is None:
        raise ValueError(f"Unknown node code: {target_node_code}")

    detector = get_detector()
    detections_created = 0
    incidents_created_before = db.scalar(select(func.count(SecurityIncident.id))) or 0
    emitted: list[dict[str, Any]] = []
    pending_events: list[tuple[str, dict[str, Any], str | None]] = []

    try:
        for i in range(count):
            source = target if (target and scenario != "normal") else nodes[int(rng.integers(0, len(nodes)))]
            destination = nodes[int(rng.integers(0, len(nodes)))]
            features = generate_event_features(scenario, source.node_type, rng)
            event = TelemetryEvent(
                event_uid=uid("EVT"),
                timestamp=utcnow() + timedelta(milliseconds=i),
                source_node_id=source.id,
                destination_node_id=destination.id,
                protocol=PROTOCOLS[int(rng.integers(0, len(PROTOCOLS)))],
                scenario_tag=scenario,
                synthetic_label="normal" if scenario == "normal" else "anomalous",
                duration_ms=round(float(rng.uniform(40, 350)), 2),
                **features,
            )
            db.add(event)
            db.flush()

            result = detector.evaluate(build_feature_dict(event))
            classification = classify_detection(result, source.criticality, scenario)
            outcome = persist_detection_and_incident(
                db,
                event=event,
                source=source,
                detector_result=result,
                classification=classification,
                session=simulation_session,
                commit=False,
                pending_events=pending_events,
            )
            if outcome["detection"]:
                detections_created += 1
            emitted.append(
                {
                    "event_uid": event.event_uid,
                    "node_code": source.code,
                    "scenario": scenario,
                    "anomaly_score": result.anomaly_score,
                    "is_anomaly": result.is_anomaly,
                    "severity": classification.severity,
                    "detection_uid": outcome["detection"].detection_uid if outcome["detection"] else None,
                }
            )

        db.commit()
    except Exception:
        db.rollback()
        pending_events.clear()
        raise

    emit_batch(pending_events)
    incidents_created = max(0, (db.scalar(select(func.count(SecurityIncident.id))) or 0) - incidents_created_before)
    return {
        "generated": count,
        "scenario": scenario,
        "target_node_code": target.code if target else None,
        "detections_created": detections_created,
        "incidents_created": incidents_created,
        "model_version": detector.metadata()["model_version"],
        "events": emitted,
    }


def telemetry_stats(db: Session) -> dict[str, Any]:
    total = db.scalar(select(func.count(TelemetryEvent.id))) or 0
    anomalous = db.scalar(select(func.count(TelemetryEvent.id)).where(TelemetryEvent.synthetic_label == "anomalous")) or 0
    detections = db.scalar(select(func.count(ThreatDetection.id))) or 0
    return {
        "total_events": total,
        "normal_events": total - anomalous,
        "anomalous_scenario_events": anomalous,
        "ml_detections": detections,
        "synthetic_only": True,
    }


def prune_old_records(db: Session, batch_size: int | None = None, commit: bool = True) -> dict[str, int]:
    """Bounded, evidence-preserving retention cleanup for telemetry, detections, and audit logs.

    When commit=True (default), this function owns the transaction and commits or rolls back.
    When commit=False, the caller owns the transaction; this function will neither commit nor
    roll back unrelated caller work.
    """
    limit = min(500, max(1, batch_size if batch_size is not None else settings.retention_batch_size))
    deleted_detections = 0
    deleted_telemetry = 0
    deleted_audit_logs = 0

    try:
        # 1. Prune oldest unlinked ThreatDetection rows (never those referenced by SecurityIncident).
        total_det = db.scalar(select(func.count(ThreatDetection.id))) or 0
        if total_det > settings.max_detections:
            det_batch = min(limit, total_det - settings.max_detections)
            protected_det_ids = select(SecurityIncident.detection_id)
            eligible_det_ids = (
                select(ThreatDetection.id)
                .where(ThreatDetection.id.not_in(protected_det_ids))
                .order_by(ThreatDetection.detected_at.asc(), ThreatDetection.id.asc())
                .limit(det_batch)
            )
            res = db.execute(delete(ThreatDetection).where(ThreatDetection.id.in_(eligible_det_ids)))
            deleted_detections = int(res.rowcount or 0)

        # 2. Prune oldest TelemetryEvent rows not referenced by any remaining ThreatDetection.
        total_tel = db.scalar(select(func.count(TelemetryEvent.id))) or 0
        if total_tel > settings.max_telemetry_events:
            tel_batch = min(limit, total_tel - settings.max_telemetry_events)
            protected_tel_ids = select(ThreatDetection.telemetry_event_id)
            eligible_tel_ids = (
                select(TelemetryEvent.id)
                .where(TelemetryEvent.id.not_in(protected_tel_ids))
                .order_by(TelemetryEvent.timestamp.asc(), TelemetryEvent.id.asc())
                .limit(tel_batch)
            )
            res = db.execute(delete(TelemetryEvent).where(TelemetryEvent.id.in_(eligible_tel_ids)))
            deleted_telemetry = int(res.rowcount or 0)

        # 3. Independently prune oldest AuditLog rows.
        total_audit = db.scalar(select(func.count(AuditLog.id))) or 0
        if total_audit > settings.max_audit_logs:
            audit_batch = min(limit, total_audit - settings.max_audit_logs)
            eligible_audit_ids = (
                select(AuditLog.id)
                .order_by(AuditLog.timestamp.asc(), AuditLog.id.asc())
                .limit(audit_batch)
            )
            res = db.execute(delete(AuditLog).where(AuditLog.id.in_(eligible_audit_ids)))
            deleted_audit_logs = int(res.rowcount or 0)

        if commit:
            db.commit()
    except Exception:
        if commit:
            db.rollback()
        raise

    return {
        "deleted_detections": deleted_detections,
        "deleted_telemetry": deleted_telemetry,
        "deleted_audit_logs": deleted_audit_logs,
    }
