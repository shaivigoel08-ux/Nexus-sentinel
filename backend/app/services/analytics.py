"""Threat Intelligence Analytics aggregations from stored synthetic records."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import case, func, select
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

    det_filters = []
    inc_filters = []
    if cutoff:
        det_filters.append(ThreatDetection.detected_at >= cutoff)
        inc_filters.append(SecurityIncident.created_at >= cutoff)
    if severity:
        sev = severity.upper()
        det_filters.append(ThreatDetection.severity == sev)
        inc_filters.append(SecurityIncident.severity == sev)
    if category:
        det_filters.append(ThreatDetection.threat_category == category)

    total_detections, avg_confidence = db.execute(
        select(
            func.count(ThreatDetection.id),
            func.coalesce(func.avg(ThreatDetection.confidence), 0.0),
        ).where(*det_filters)
    ).one()
    total_detections = int(total_detections or 0)
    mean_confidence = float(avg_confidence or 0.0)

    severity_counts = {level: 0 for level in ("LOW", "MEDIUM", "HIGH", "CRITICAL")}
    for sev_val, cnt in (
        db.query(ThreatDetection.severity, func.count(ThreatDetection.id))
        .filter(*det_filters)
        .group_by(ThreatDetection.severity)
        .all()
    ):
        severity_counts[sev_val] = int(cnt)

    category_rows = (
        db.query(ThreatDetection.threat_category, func.count(ThreatDetection.id))
        .filter(*det_filters)
        .group_by(ThreatDetection.threat_category)
        .order_by(func.count(ThreatDetection.id).desc())
        .all()
    )

    total_incidents, resolved = db.execute(
        select(
            func.count(SecurityIncident.id),
            func.coalesce(
                func.sum(case((SecurityIncident.status.in_(("recovered", "dismissed")), 1), else_=0)),
                0,
            ),
        ).where(*inc_filters)
    ).one()
    total_incidents = int(total_incidents or 0)
    resolved = int(resolved or 0)

    top_nodes = (
        db.query(
            NetworkNode.id,
            NetworkNode.code,
            NetworkNode.node_type,
            NetworkNode.status,
            NetworkNode.risk_score,
        )
        .order_by(NetworkNode.risk_score.desc())
        .limit(8)
        .all()
    )
    top_node_ids = [row[0] for row in top_nodes]
    flagged_by_node: dict[int, int] = {}
    open_inc_by_node: dict[int, int] = {}
    if top_node_ids:
        flagged_by_node = {
            nid: int(cnt)
            for nid, cnt in db.query(ThreatDetection.node_id, func.count(ThreatDetection.id))
            .filter(ThreatDetection.node_id.in_(top_node_ids), *det_filters)
            .group_by(ThreatDetection.node_id)
            .all()
        }
        open_inc_by_node = {
            nid: int(cnt)
            for nid, cnt in db.query(SecurityIncident.node_id, func.count(SecurityIncident.id))
            .filter(
                SecurityIncident.node_id.in_(top_node_ids),
                SecurityIncident.status.in_(("open", "investigating", "contained")),
                *inc_filters,
            )
            .group_by(SecurityIncident.node_id)
            .all()
        }

    top_risk_nodes = [
        {
            "node_id": node_id,
            "code": code,
            "node_type": node_type,
            "status": status,
            "risk_score": round(float(risk), 2),
            "detections": flagged_by_node.get(node_id, 0),
            "open_incidents": open_inc_by_node.get(node_id, 0),
        }
        for node_id, code, node_type, status, risk in top_nodes
    ]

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

    audit_counts = {
        action: int(cnt)
        for action, cnt in db.query(AuditLog.action, func.count(AuditLog.id))
        .filter(AuditLog.action.like("response.%"))
        .group_by(AuditLog.action)
        .all()
    }
    approvals = audit_counts.get("response.approve_containment", 0)
    rejections = audit_counts.get("response.reject_containment", 0)
    recoveries = audit_counts.get("response.recover_node", 0)
    total_audit_events = sum(audit_counts.values())

    durations = []
    for created_at, timeline in (
        db.query(SecurityIncident.created_at, SecurityIncident.timeline)
        .filter(SecurityIncident.status.in_(("recovered", "contained")), *inc_filters)
        .all()
    ):
        for entry in timeline or []:
            if entry.get("event") in ("recovery_completed", "simulated_containment"):
                try:
                    end_ts = datetime.fromisoformat(entry["timestamp"])
                    durations.append(max(0.0, (as_utc(end_ts) - as_utc(created_at)).total_seconds() / 60.0))
                except (ValueError, KeyError, TypeError):
                    pass
                break

    return {
        "total_nodes": db.scalar(select(func.count(NetworkNode.id))) or 0,
        "total_telemetry_events": db.scalar(select(func.count(TelemetryEvent.id))) or 0,
        "total_detections": total_detections,
        "total_incidents": total_incidents,
        "resolved_incidents": resolved,
        "resolution_rate": round(100.0 * resolved / total_incidents, 2) if total_incidents else 0.0,
        "network_health_score": compute_network_health(db),
        "mean_detection_confidence": round(mean_confidence, 4),
        "severity_distribution": [
            {"severity": level, "count": severity_counts[level]} for level in ("LOW", "MEDIUM", "HIGH", "CRITICAL")
        ],
        "threat_trends": activity,
        "top_risk_nodes": top_risk_nodes,
        "category_distribution": [
            {"category": name, "count": int(count)} for name, count in category_rows
        ],
        "network_health_history": health_history,
        "response_performance": {
            "approvals": approvals,
            "rejections": rejections,
            "recoveries": recoveries,
            "mean_response_minutes": round(sum(durations) / len(durations), 2) if durations else 0.0,
            "samples": len(durations),
            "audit_events": total_audit_events,
        },
        "generated_at": utcnow(),
    }
