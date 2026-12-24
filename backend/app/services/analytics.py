"""Threat Intelligence Analytics aggregations from stored synthetic records."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.sentinel import AuditLog, NetworkNode, SecurityIncident, TelemetryEvent, ThreatDetection, utcnow
from app.services.dashboard import _hourly_activity, as_utc, compute_network_health


def build_analytics_overview(
    db: Session,
    hours: int | None = None,
    severity: str | None = None,
    category: str | None = None,
) -> dict[str, Any]:
    cutoff = utcnow() - timedelta(hours=hours) if hours else None

    det_query = select(ThreatDetection)
    inc_query = select(SecurityIncident)
    tel_query = select(TelemetryEvent)
    if cutoff:
        det_query = det_query.where(ThreatDetection.detected_at >= cutoff)
        inc_query = inc_query.where(SecurityIncident.created_at >= cutoff)
        tel_query = tel_query.where(TelemetryEvent.timestamp >= cutoff)
    if severity:
        det_query = det_query.where(ThreatDetection.severity == severity.upper())
        inc_query = inc_query.where(SecurityIncident.severity == severity.upper())
    if category:
        det_query = det_query.where(ThreatDetection.threat_category == category)

    detections = list(db.scalars(det_query).all())
    incidents = list(db.scalars(inc_query).all())
    node_codes = {n.id: n.code for n in db.scalars(select(NetworkNode)).all()}

    severity_counts = {level: 0 for level in ("LOW", "MEDIUM", "HIGH", "CRITICAL")}
    category_counts: dict[str, int] = {}
    for det in detections:
        severity_counts[det.severity] = severity_counts.get(det.severity, 0) + 1
        category_counts[det.threat_category] = category_counts.get(det.threat_category, 0) + 1

    resolved = sum(1 for i in incidents if i.status in ("recovered", "dismissed"))
    mean_confidence = sum(d.confidence for d in detections) / len(detections) if detections else 0.0

    top_nodes = db.query(
        NetworkNode.id,
        NetworkNode.code,
        NetworkNode.node_type,
        NetworkNode.status,
        NetworkNode.risk_score,
    ).order_by(NetworkNode.risk_score.desc()).limit(8).all()
    top_risk_nodes = []
    for node_id, code, node_type, status, risk in top_nodes:
        flagged = sum(1 for d in detections if d.node_id == node_id)
        open_inc = sum(
            1
            for i in incidents
            if i.node_id == node_id and i.status in ("open", "investigating", "contained")
        )
        top_risk_nodes.append(
            {
                "node_id": node_id,
                "code": code,
                "node_type": node_type,
                "status": status,
                "risk_score": round(float(risk), 2),
                "detections": flagged,
                "open_incidents": open_inc,
            }
        )

    # Health history derived from actual hourly detection counts relative to baseline traffic.
    activity = _hourly_activity(db, 12)
    health_history = [
        {
            "hour": bucket["hour"],
            "health_score": round(max(0.0, min(100.0, 98.0 - bucket["detections"] * 3.5 - max(0, bucket["events"] - 20) * 0.08)), 2),
            "events": bucket["events"],
            "detections": bucket["detections"],
        }
        for bucket in activity
    ]

    response_actions = db.scalars(select(AuditLog).where(AuditLog.action.like("response.%"))).all()
    approvals = sum(1 for a in response_actions if a.action == "response.approve_containment")
    rejections = sum(1 for a in response_actions if a.action == "response.reject_containment")
    recoveries = sum(1 for a in response_actions if a.action == "response.recover_node")

    durations = []
    for incident in incidents:
        if incident.status in ("recovered", "contained"):
            for entry in incident.timeline or []:
                if entry.get("event") in ("recovery_completed", "simulated_containment"):
                    try:
                        from datetime import datetime

                        end_ts = datetime.fromisoformat(entry["timestamp"])
                        created = as_utc(incident.created_at)
                        durations.append(max(0.0, (as_utc(end_ts) - created).total_seconds() / 60.0))
                    except (ValueError, KeyError, TypeError):
                        pass
                    break

    return {
        "total_nodes": db.scalar(select(func.count(NetworkNode.id))) or 0,
        "total_telemetry_events": db.scalar(select(func.count(TelemetryEvent.id))) or 0,
        "total_detections": len(detections),
        "total_incidents": len(incidents),
        "resolved_incidents": resolved,
        "resolution_rate": round(100.0 * resolved / len(incidents), 2) if incidents else 0.0,
        "network_health_score": compute_network_health(db),
        "mean_detection_confidence": round(mean_confidence, 4),
        "severity_distribution": [
            {"severity": level, "count": severity_counts[level]} for level in ("LOW", "MEDIUM", "HIGH", "CRITICAL")
        ],
        "threat_trends": activity,
        "top_risk_nodes": top_risk_nodes,
        "category_distribution": [
            {"category": name, "count": count} for name, count in sorted(category_counts.items(), key=lambda x: -x[1])
        ],
        "network_health_history": health_history,
        "response_performance": {
            "approvals": approvals,
            "rejections": rejections,
            "recoveries": recoveries,
            "mean_response_minutes": round(sum(durations) / len(durations), 2) if durations else 0.0,
            "samples": len(durations),
            "audit_events": len(response_actions),
        },
        "generated_at": utcnow(),
    }
