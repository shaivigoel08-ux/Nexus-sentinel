"""Security incident management API."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.core.security import sanitize_text, verify_analyst_token
from app.models.sentinel import SecurityIncident, utcnow
from app.schemas.sentinel import IncidentPatchRequest, SecurityIncidentOut
from app.services.detection import append_timeline, audit, emit
from app.services.queries import incident_to_out, incidents_to_out, paginate

router = APIRouter(prefix="/incidents", tags=["incidents"])


def _require_analyst(x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token")) -> str:
    return verify_analyst_token(x_analyst_token)


@router.get("")
def list_incidents(
    severity: Optional[str] = Query(default=None, max_length=16),
    status: Optional[str] = Query(default=None, max_length=24),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    query = select(SecurityIncident)
    if severity:
        query = query.where(SecurityIncident.severity == severity.upper())
    if status:
        query = query.where(SecurityIncident.status == status)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(SecurityIncident.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    return {
        "items": [item.model_dump(mode="json") for item in incidents_to_out(db, rows)],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/unified")
def list_unified_incidents(
    severity: Optional[str] = Query(default=None, max_length=16),
    status: Optional[str] = Query(default=None, max_length=32),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """Aggregate Phase 1 SecurityIncident and Phase 5 Phase5Incident records cleanly."""
    from app.threat_intelligence.models import Phase5Incident

    items: list[dict] = []
    legacy_rows = list(db.scalars(select(SecurityIncident).order_by(SecurityIncident.created_at.desc()).limit(200)).all())
    for inc in incidents_to_out(db, legacy_rows):
        d = inc.model_dump(mode="json")
        if severity and d.get("severity", "").upper() != severity.upper():
            continue
        if status and d.get("status", "").lower() != status.lower():
            continue
        items.append(
            {
                "id": d["id"],
                "incident_uid": d["incident_uid"],
                "legacy_incident_id": d["id"],
                "source": "legacy",
                "title": d["title"],
                "status": d["status"],
                "severity": d["severity"],
                "risk_score": d.get("risk_score", 0.0),
                "node_code": d.get("node_code"),
                "assigned_to": d.get("analyst_decision"),
                "created_at": d.get("created_at"),
                "updated_at": d.get("updated_at") or d.get("created_at"),
            }
        )

    try:
        p5_rows = list(db.scalars(select(Phase5Incident).order_by(Phase5Incident.created_at.desc()).limit(200)).all())
        for p5 in p5_rows:
            sev = str(getattr(p5, "severity", "MEDIUM") or "MEDIUM")
            st = str(getattr(p5, "status", "OPEN") or "OPEN")
            if severity and sev.upper() != severity.upper():
                continue
            if status and st.lower() != status.lower():
                continue
            items.append(
                {
                    "id": p5.id,
                    "incident_uid": p5.incident_uid,
                    "legacy_incident_id": getattr(p5, "legacy_incident_id", None),
                    "source": "phase5",
                    "title": p5.title,
                    "status": st,
                    "severity": sev,
                    "risk_score": float(getattr(p5, "risk_score", 0.0) or 0.0),
                    "node_code": getattr(p5, "affected_node_code", None),
                    "assigned_to": getattr(p5, "assigned_to", None),
                    "created_at": p5.created_at.isoformat() if getattr(p5, "created_at", None) else None,
                    "updated_at": p5.updated_at.isoformat() if getattr(p5, "updated_at", None) else None,
                }
            )
    except Exception:
        # Phase 5 table may be absent on minimal legacy databases
        pass

    items.sort(key=lambda x: x.get("created_at") or "", reverse=True)
    total = len(items)
    start = (page - 1) * page_size
    return {
        "items": items[start : start + page_size],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/{incident_id}", response_model=SecurityIncidentOut)
def get_incident(incident_id: int, db: Session = Depends(get_db)):
    incident = db.get(SecurityIncident, incident_id)
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")
    return incident_to_out(db, incident)


@router.patch("/{incident_id}", response_model=SecurityIncidentOut)
def patch_incident(
    incident_id: int,
    payload: IncidentPatchRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    incident = db.get(SecurityIncident, incident_id)
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")
    if payload.status:
        if payload.status == "contained" or payload.status == "recovered":
            raise HTTPException(
                status_code=409,
                detail="Containment and recovery statuses require the approved response workflow",
            )
        previous = incident.status
        incident.status = payload.status
        append_timeline(incident, "status_updated", actor, f"Status changed from {previous} to {payload.status}.")
        if payload.status == "dismissed":
            incident.closed_at = utcnow()
    if payload.analyst_decision is not None:
        incident.analyst_decision = sanitize_text(payload.analyst_decision, 200, "analyst_decision")
    db.commit()
    audit(
        db,
        actor,
        "incident.update",
        "security_incident",
        incident.incident_uid,
        details={"status": payload.status, "analyst_decision": payload.analyst_decision},
    )
    db.commit()
    out = incident_to_out(db, incident)
    emit("incident", out.model_dump(mode="json"), "incident")
    return out
