"""Security incident management API."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.core.security import sanitize_text
from app.models.sentinel import SecurityIncident, utcnow
from app.schemas.sentinel import IncidentPatchRequest, SecurityIncidentOut
from app.services.detection import append_timeline, audit, emit
from app.services.queries import incident_to_out, incidents_to_out, paginate

router = APIRouter(prefix="/incidents", tags=["incidents"])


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


@router.get("/{incident_id}", response_model=SecurityIncidentOut)
def get_incident(incident_id: int, db: Session = Depends(get_db)):
    incident = db.get(SecurityIncident, incident_id)
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")
    return incident_to_out(db, incident)


@router.patch("/{incident_id}", response_model=SecurityIncidentOut)
def patch_incident(incident_id: int, payload: IncidentPatchRequest, db: Session = Depends(get_db)):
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
        append_timeline(incident, "status_updated", "analyst", f"Status changed from {previous} to {payload.status}.")
        if payload.status == "dismissed":
            incident.closed_at = utcnow()
    if payload.analyst_decision is not None:
        incident.analyst_decision = sanitize_text(payload.analyst_decision, 200, "analyst_decision")
    db.commit()
    audit(
        db,
        "analyst",
        "incident.update",
        "security_incident",
        incident.incident_uid,
        details={"status": payload.status, "analyst_decision": payload.analyst_decision},
    )
    db.commit()
    out = incident_to_out(db, incident)
    emit("incident", out.model_dump(mode="json"), "incident")
    return out
