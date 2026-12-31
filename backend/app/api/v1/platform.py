"""Platform compatibility endpoints: Audit, Events (persisted + WS broadcast), Reports, Analytics Compare/Export."""

from __future__ import annotations

import csv
import io
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import verify_analyst_token
from app.database.session import get_db
from app.models.sentinel import AuditLog, PlatformRecentEvent, SecurityIncident, ThreatDetection, utcnow
from app.services.analytics import build_analytics_overview
from app.services.intelligence import build_intelligence_assessment
from app.services.queries import incident_to_out, paginate
from app.websocket.manager import manager

router = APIRouter(tags=["platform"])


class EventIngestRequest(BaseModel):
    event_uid: Optional[str] = Field(default=None, max_length=64)
    event_type: str = Field(default="telemetry", max_length=64)
    channel: str = Field(default="telemetry", max_length=64)
    payload: dict = Field(default_factory=dict)


@router.get("/audit/summary")
def audit_summary(db: Session = Depends(get_db)):
    total = db.scalar(select(func.count(AuditLog.id))) or 0
    rows = db.query(AuditLog.outcome, func.count(AuditLog.id)).group_by(AuditLog.outcome).all()
    by_outcome = {str(k or "unknown"): int(v) for k, v in rows}
    action_rows = db.query(AuditLog.action, func.count(AuditLog.id)).group_by(AuditLog.action).all()
    by_action = {str(k): int(v) for k, v in sorted(action_rows, key=lambda x: x[1], reverse=True)[:12]}
    return {
        "total_events": int(total),
        "by_outcome": by_outcome,
        "by_action": by_action,
        "success_count": by_outcome.get("success", 0),
        "denied_count": by_outcome.get("denied", 0),
        "failure_count": by_outcome.get("failure", 0) + by_outcome.get("error", 0),
    }


@router.get("/audit/events")
def audit_events(
    action: Optional[str] = Query(default=None, max_length=80),
    actor: Optional[str] = Query(default=None, max_length=80),
    outcome: Optional[str] = Query(default=None, max_length=32),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    query = select(AuditLog)
    if action:
        query = query.where(AuditLog.action.ilike(f"%{action.strip()}%"))
    if actor:
        query = query.where(AuditLog.actor.ilike(f"%{actor.strip()}%"))
    if outcome:
        query = query.where(AuditLog.outcome == outcome.strip())
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(AuditLog.timestamp.desc()).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    items = [
        {
            "id": r.id,
            "timestamp": r.timestamp.isoformat() if r.timestamp else None,
            "actor": r.actor,
            "action": r.action,
            "target_type": r.target_type,
            "target_id": r.target_id,
            "outcome": r.outcome,
            "details": r.details or {},
        }
        for r in rows
    ]
    return {"items": items, "pagination": paginate(total, page, page_size)}


@router.get("/events/recent")
def recent_events(limit: int = Query(default=30, ge=1, le=100), db: Session = Depends(get_db)):
    rows = list(
        db.scalars(select(PlatformRecentEvent).order_by(PlatformRecentEvent.timestamp.desc()).limit(limit)).all()
    )
    if rows:
        return {
            "items": [
                {
                    "event_uid": r.event_uid,
                    "event_type": r.event_type,
                    "channel": r.channel,
                    "timestamp": r.timestamp.isoformat() if r.timestamp else datetime.now(timezone.utc).isoformat(),
                    "payload": r.payload_json or {},
                }
                for r in rows
            ],
            "source": "platform_events",
        }

    dets = list(db.scalars(select(ThreatDetection).order_by(ThreatDetection.detected_at.desc()).limit(limit)).all())
    items = [
        {
            "event_uid": d.detection_uid,
            "event_type": "detection",
            "channel": "detection",
            "timestamp": d.detected_at.isoformat() if d.detected_at else datetime.now(timezone.utc).isoformat(),
            "payload": {
                "action": "created",
                "detection_uid": d.detection_uid,
                "severity": d.severity,
                "threat_category": d.threat_category,
                "anomaly_score": d.anomaly_score,
            },
        }
        for d in dets
    ]
    return {"items": items, "source": "detection_log"}


@router.post("/events/ingest", status_code=201)
def ingest_event(
    payload: EventIngestRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    verify_analyst_token(x_analyst_token)
    event_uid = payload.event_uid or f"EVB-{uuid.uuid4().hex[:10].upper()}"
    existing = db.scalar(select(PlatformRecentEvent).where(PlatformRecentEvent.event_uid == event_uid))
    if existing:
        ev = {
            "event_uid": existing.event_uid,
            "event_type": existing.event_type,
            "channel": existing.channel,
            "timestamp": existing.timestamp.isoformat() if existing.timestamp else datetime.now(timezone.utc).isoformat(),
            "payload": existing.payload_json or {},
        }
        return {"accepted": True, "duplicate": True, "event": ev}

    row = PlatformRecentEvent(
        event_uid=event_uid,
        event_type=payload.event_type,
        channel=payload.channel,
        payload_json=payload.payload,
        timestamp=utcnow(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    ev = {
        "event_uid": row.event_uid,
        "event_type": row.event_type,
        "channel": row.channel,
        "timestamp": row.timestamp.isoformat(),
        "payload": row.payload_json or {},
    }
    manager.broadcast_sync(row.event_type, {**ev["payload"], "event_uid": row.event_uid}, channel=row.channel)
    return {"accepted": True, "duplicate": False, "event": ev}


@router.get("/reports/incidents")
def list_reportable_incidents(db: Session = Depends(get_db)):
    rows = list(db.scalars(select(SecurityIncident).order_by(SecurityIncident.created_at.desc()).limit(50)).all())
    items = [
        {
            "id": i.id,
            "incident_uid": i.incident_uid,
            "title": i.title,
            "severity": i.severity,
            "status": i.status,
            "risk_score": i.risk_score,
            "created_at": i.created_at.isoformat() if i.created_at else None,
        }
        for i in rows
    ]
    return {"items": items, "total": len(items)}


@router.get("/reports/incidents/{incident_uid}")
def get_incident_report(
    incident_uid: str,
    format: str = Query(default="json", pattern="^(json|markdown|md)$"),
    db: Session = Depends(get_db),
):
    inc = db.scalar(select(SecurityIncident).where(SecurityIncident.incident_uid == incident_uid))
    if not inc and incident_uid.isdigit():
        inc = db.get(SecurityIncident, int(incident_uid))
    if not inc:
        raise HTTPException(status_code=404, detail="Incident report not found")
    assessment = build_intelligence_assessment(db, inc)
    inc_out = incident_to_out(db, inc).model_dump(mode="json")

    def _serialize_rec(r):
        if isinstance(r, (dict, str, int, float, bool)) or r is None:
            return r
        return {
            "id": getattr(r, "id", None),
            "title": getattr(r, "title", None) or getattr(r, "action_type", None) or str(r),
            "action_type": getattr(r, "action_type", None),
            "priority": getattr(r, "priority", None),
            "rationale": getattr(r, "rationale", None),
            "status": getattr(r, "status", None),
        }

    doc = {
        "report_uid": f"RPT-{inc.incident_uid}",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "incident": inc_out,
        "summary": assessment["summary"],
        "severity": assessment["severity"],
        "risk_score": assessment["risk_score"],
        "threat_classification": assessment["threat_classification"],
        "evidence": assessment["evidence"],
        "recommendations": [_serialize_rec(r) for r in (assessment.get("recommendations") or [])],
        "recovery_recommendations": [_serialize_rec(r) for r in (assessment.get("recovery_recommendations") or [])],
        "confidence": assessment["confidence"],
        "simulated_only": True,
    }
    if format in ("markdown", "md"):
        md = (
            f"# Incident Report: {inc.incident_uid}\n\n"
            f"- **Title**: {inc.title}\n"
            f"- **Severity**: {inc.severity}\n"
            f"- **Status**: {inc.status}\n"
            f"- **Risk Score**: {inc.risk_score}\n\n"
            f"## Summary\n\n{assessment['summary']}\n"
        )
        return PlainTextResponse(md, media_type="text/markdown")
    return doc


@router.get("/analytics/compare")
def analytics_compare(
    hours: int = Query(default=24, ge=1, le=720),
    db: Session = Depends(get_db),
):
    current = build_analytics_overview(db, hours=hours)
    baseline = build_analytics_overview(db, hours=None)
    return {
        "window_hours": hours,
        "current": current,
        "baseline": baseline,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/analytics/export")
def analytics_export(
    hours: Optional[int] = Query(default=None, ge=1, le=720),
    format: str = Query(default="json", pattern="^(json|csv)$"),
    db: Session = Depends(get_db),
):
    ov = build_analytics_overview(db, hours=hours)
    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["severity", "count"])
        for row in ov.get("severity_distribution", []):
            writer.writerow([row.get("severity", ""), row.get("count", 0)])
        return PlainTextResponse(buf.getvalue(), media_type="text/csv")
    return ov
