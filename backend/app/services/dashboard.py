"""Command Center metrics computed strictly from stored backend records."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.ml.detector import get_detector
from app.models.sentinel import (
    NetworkNode,
    SecurityIncident,
    TelemetryEvent,
    ThreatDetection,
    utcnow,
)
from app.schemas.sentinel import SecurityIncidentOut
from app.services.queries import incidents_to_out
from app.simulation.engine import engine


def compute_network_health(db: Session) -> float:
    stats = db.query(
        func.count(NetworkNode.id),
        func.avg(NetworkNode.risk_score),
        func.sum(case((NetworkNode.status == "suspicious", 1), else_=0)),
        func.sum(case((NetworkNode.status == "isolated", 1), else_=0)),
    ).one()
    total, avg_risk, suspicious, isolated = stats
    if not total:
        return 100.0
    critical_incidents = db.scalar(
        select(func.count(SecurityIncident.id)).where(
            SecurityIncident.status.in_(("open", "investigating")),
            SecurityIncident.severity == "CRITICAL",
        )
    ) or 0
    penalty = (avg_risk or 0.0) * 0.45 + (suspicious or 0) * 1.0 + (isolated or 0) * 1.5 + critical_incidents * 3.0
    return round(max(0.0, min(100.0, 100.0 - penalty)), 2)


def as_utc(value: datetime) -> datetime:
    """Normalize SQLite naive timestamps and PostgreSQL aware timestamps to UTC."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _hourly_activity(db: Session, hours: int = 12) -> list[dict[str, Any]]:
    now = as_utc(utcnow()).replace(minute=0, second=0, microsecond=0)
    buckets = [
        {
            "hour": (now - timedelta(hours=offset)).strftime("%H:%M"),
            "start": now - timedelta(hours=offset),
            "end": now - timedelta(hours=offset) + timedelta(hours=1),
            "events": 0,
            "detections": 0,
        }
        for offset in range(hours - 1, -1, -1)
    ]
    events = db.scalars(
        select(TelemetryEvent.timestamp).where(TelemetryEvent.timestamp >= buckets[0]["start"])
    ).all()
    detections = db.scalars(
        select(ThreatDetection.detected_at).where(ThreatDetection.detected_at >= buckets[0]["start"])
    ).all()
    for ts in events:
        idx = int((as_utc(ts) - buckets[0]["start"]).total_seconds() // 3600)
        if 0 <= idx < len(buckets):
            buckets[idx]["events"] += 1
    for ts in detections:
        idx = int((as_utc(ts) - buckets[0]["start"]).total_seconds() // 3600)
        if 0 <= idx < len(buckets):
            buckets[idx]["detections"] += 1
    return [{"hour": b["hour"], "events": b["events"], "detections": b["detections"]} for b in buckets]


def build_dashboard_overview(db: Session) -> dict[str, Any]:
    status_counts = dict(db.query(NetworkNode.status, func.count(NetworkNode.id)).group_by(NetworkNode.status).all())
    total_nodes = sum(status_counts.values())
    active_incidents = db.scalar(
        select(func.count(SecurityIncident.id)).where(SecurityIncident.status.in_(("open", "investigating", "contained")))
    ) or 0
    critical_incidents = db.scalar(
        select(func.count(SecurityIncident.id)).where(
            SecurityIncident.status.in_(("open", "investigating")),
            SecurityIncident.severity == "CRITICAL",
        )
    ) or 0
    total_detections = db.scalar(select(func.count(ThreatDetection.id))) or 0
    total_telemetry = db.scalar(select(func.count(TelemetryEvent.id))) or 0
    avg_risk = db.scalar(select(func.avg(NetworkNode.risk_score))) or 0.0
    severity_rows = db.query(ThreatDetection.severity, func.count(ThreatDetection.id)).group_by(ThreatDetection.severity).all()
    severity_distribution = {level: 0 for level in ("LOW", "MEDIUM", "HIGH", "CRITICAL")}
    for level, count in severity_rows:
        severity_distribution[level] = int(count)

    recent_telemetry = list(
        db.scalars(select(TelemetryEvent).order_by(TelemetryEvent.timestamp.desc()).limit(12)).all()
    )
    recent_node_ids = {ev.source_node_id for ev in recent_telemetry}
    node_codes = (
        dict(db.query(NetworkNode.id, NetworkNode.code).where(NetworkNode.id.in_(recent_node_ids)).all())
        if recent_node_ids
        else {}
    )
    recent_events = [
        {
            "event_uid": ev.event_uid,
            "timestamp": ev.timestamp.isoformat(),
            "node_code": node_codes.get(ev.source_node_id, "UNKNOWN"),
            "scenario_tag": ev.scenario_tag,
            "traffic_bytes": round(ev.traffic_bytes, 1),
            "synthetic_label": ev.synthetic_label,
            "protocol": ev.protocol,
        }
        for ev in recent_telemetry
    ]

    recent_incidents = list(
        db.scalars(select(SecurityIncident).order_by(SecurityIncident.created_at.desc()).limit(6)).all()
    )
    sim_status = engine.status(db)
    return {
        "total_nodes": total_nodes,
        "healthy_nodes": int(status_counts.get("healthy", 0)),
        "suspicious_nodes": int(status_counts.get("suspicious", 0)),
        "isolated_nodes": int(status_counts.get("isolated", 0)),
        "recovering_nodes": int(status_counts.get("recovering", 0)),
        "active_incidents": int(active_incidents),
        "critical_incidents": int(critical_incidents),
        "total_detections": int(total_detections),
        "anomalous_detections": int(total_detections),
        "total_telemetry_events": int(total_telemetry),
        "network_health_score": compute_network_health(db),
        "avg_risk_score": round(float(avg_risk), 2),
        "simulation_status": sim_status["status"],
        "simulation_scenario": sim_status["scenario"],
        "model_version": get_detector().metadata()["model_version"],
        "severity_distribution": severity_distribution,
        "recent_events": recent_events,
        "recent_incidents": [item.model_dump(mode="json") for item in incidents_to_out(db, recent_incidents)],
        "threat_activity": _hourly_activity(db, 12),
        "generated_at": utcnow(),
    }
