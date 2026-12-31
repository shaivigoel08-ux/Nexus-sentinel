"""Detection persistence, incident correlation and real-time emission."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ml.classify import ClassificationResult
from app.ml.detector import DetectionResult
from app.models.sentinel import (
    AIRecommendation,
    AuditLog,
    NetworkNode,
    RiskAssessment,
    SecurityIncident,
    SimulationSession,
    TelemetryEvent,
    ThreatDetection,
    utcnow,
)
from app.services.intelligence import build_recommendations
from app.services.risk import compute_risk_assessment
from app.services.seed import uid
from app.websocket.manager import manager

logger = logging.getLogger("nexus.detection")


def emit(event_type: str, data: dict[str, Any], channel: str | None = None) -> None:
    """Broadcast from sync services (including Starlette worker threads)."""
    manager.broadcast_sync(event_type, data, channel)


def emit_batch(events: list[tuple[str, dict[str, Any], str | None]]) -> None:
    """Publish post-commit WebSocket events, deduplicating node-status updates per node."""
    latest_node_index: dict[Any, int] = {}
    for idx, (event_type, data, _channel) in enumerate(events):
        if event_type == "node" and "node_id" in data:
            latest_node_index[data["node_id"]] = idx

    for idx, (event_type, data, channel) in enumerate(events):
        if event_type == "node" and "node_id" in data:
            if latest_node_index.get(data["node_id"]) != idx:
                continue
        try:
            emit(event_type, data, channel)
        except Exception as exc:
            safe_id = (
                data.get("event_uid")
                or data.get("detection_uid")
                or data.get("incident_uid")
                or data.get("node_code")
                or data.get("node_id")
                or "unknown"
            )
            logger.warning(
                "WebSocket emit failed for event_type=%s channel=%s ref=%s (%s)",
                event_type,
                channel,
                safe_id,
                type(exc).__name__,
            )


def append_timeline(incident: SecurityIncident, event: str, actor: str, detail: str) -> None:
    entries = list(incident.timeline or [])
    entries.append({"timestamp": utcnow().isoformat(), "event": event, "actor": actor, "detail": detail})
    incident.timeline = entries


def audit(
    db: Session,
    actor: str,
    action: str,
    target_type: str,
    target_id: str | None,
    outcome: str = "success",
    details: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        actor=actor,
        action=action,
        target_type=target_type,
        target_id=target_id,
        outcome=outcome,
        details=details or {},
    )
    db.add(entry)
    db.flush()
    return entry


def persist_detection_and_incident(
    db: Session,
    *,
    event: TelemetryEvent,
    source: NetworkNode,
    detector_result: DetectionResult,
    classification: ClassificationResult,
    session: SimulationSession | None = None,
    commit: bool = True,
    pending_events: list[tuple[str, dict[str, Any], str | None]] | None = None,
) -> dict[str, Any]:
    local_events: list[tuple[str, dict[str, Any], str | None]] = (
        pending_events if pending_events is not None else []
    )
    local_events.append(
        (
            "telemetry",
            {
                "event_uid": event.event_uid,
                "node_code": source.code,
                "scenario_tag": event.scenario_tag,
                "timestamp": event.timestamp.isoformat(),
            },
            "telemetry",
        )
    )

    if not detector_result.is_anomaly:
        if session:
            session.events_processed += 1
        if commit:
            try:
                db.commit()
            except Exception:
                db.rollback()
                raise
            emit_batch(local_events)
        return {"detection": None, "incident": None, "anomaly": False}

    detection = ThreatDetection(
        detection_uid=uid("DET"),
        telemetry_event_id=event.id,
        node_id=source.id,
        detected_at=utcnow(),
        model_name=detector_result.model_name,
        model_version=detector_result.model_version,
        anomaly_score=detector_result.anomaly_score,
        threshold=detector_result.threshold,
        confidence=detector_result.confidence,
        confidence_definition=detector_result.confidence_definition,
        is_anomaly=True,
        threat_category=classification.threat_category,
        severity=classification.severity,
        explanation=classification.explanation,
        classification_reason=classification.classification_reason,
        feature_contributions=detector_result.feature_contributions,
    )
    db.add(detection)
    db.flush()

    if source.status == "healthy":
        source.status = "suspicious"
    source.risk_score = max(source.risk_score, round(detector_result.anomaly_score * 70.0, 2))

    existing = db.scalar(
        select(SecurityIncident).where(
            SecurityIncident.node_id == source.id,
            SecurityIncident.status.in_(("open", "investigating", "contained")),
        )
    )

    incident = existing
    if incident is None:
        incident = SecurityIncident(
            incident_uid=uid("INC"),
            title=f"{classification.threat_category} on {source.code}",
            node_id=source.id,
            detection_id=detection.id,
            simulation_session_id=session.id if session else None,
            severity=classification.severity,
            status="open",
            risk_score=0.0,
            timeline=[],
        )
        db.add(incident)
        db.flush()
        append_timeline(
            incident,
            "incident_created",
            "ml_engine",
            f"Created from {detection.detection_uid} (score {detection.anomaly_score:.3f}, {detection.severity}).",
        )
        if session:
            session.incidents_created += 1
    else:
        if classification.severity in ("CRITICAL", "HIGH") and incident.severity in ("LOW", "MEDIUM"):
            incident.severity = classification.severity
        append_timeline(
            incident,
            "correlated_detection",
            "ml_engine",
            f"Correlated additional anomaly {detection.detection_uid} (score {detection.anomaly_score:.3f}).",
        )

    assessment = compute_risk_assessment(db, source, detection)
    existing_assessment = db.scalar(
        select(RiskAssessment).where(RiskAssessment.incident_id == incident.id)
    )
    if existing_assessment:
        existing_assessment.risk_score = assessment["risk_score"]
        existing_assessment.risk_category = assessment["risk_category"]
        existing_assessment.explanation = assessment["explanation"]
        existing_assessment.evidence = assessment["evidence"]
        existing_assessment.assessed_at = assessment["assessed_at"]
        risk_record = existing_assessment
    else:
        risk_record = RiskAssessment(
            incident_id=incident.id,
            node_id=source.id,
            risk_score=assessment["risk_score"],
            risk_category=assessment["risk_category"],
            explanation=assessment["explanation"],
            evidence=assessment["evidence"],
            assessed_at=assessment["assessed_at"],
        )
        db.add(risk_record)
    incident.risk_score = assessment["risk_score"]
    db.flush()

    if not incident.recommendations:
        for rec in build_recommendations(incident, detection, risk_record, source):
            db.add(AIRecommendation(**rec))
    db.flush()

    audit(
        db,
        "ml_engine",
        "threat_detected",
        "threat_detection",
        detection.detection_uid,
        details={
            "node_code": source.code,
            "severity": detection.severity,
            "anomaly_score": detection.anomaly_score,
            "incident_uid": incident.incident_uid,
            "model_version": detection.model_version,
        },
    )
    if session:
        session.events_processed += 1
        session.detections_created += 1

    detection_payload = {
        "id": detection.id,
        "detection_uid": detection.detection_uid,
        "node_id": source.id,
        "node_code": source.code,
        "anomaly_score": detection.anomaly_score,
        "confidence": detection.confidence,
        "severity": detection.severity,
        "threat_category": detection.threat_category,
        "explanation": detection.explanation,
        "incident_id": incident.id,
        "detected_at": detection.detected_at.isoformat(),
    }
    incident_payload = {
        "id": incident.id,
        "incident_uid": incident.incident_uid,
        "node_code": source.code,
        "severity": incident.severity,
        "status": incident.status,
        "risk_score": incident.risk_score,
    }
    local_events.append(("detection", detection_payload, "detection"))
    local_events.append(("incident", incident_payload, "incident"))
    local_events.append(
        ("node", {"node_id": source.id, "code": source.code, "status": source.status, "risk_score": source.risk_score}, "node")
    )

    if commit:
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
        emit_batch(local_events)

    return {"detection": detection, "incident": incident, "assessment": risk_record, "anomaly": True}
