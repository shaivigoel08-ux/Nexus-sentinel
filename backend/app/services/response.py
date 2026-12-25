"""Safe, explicitly approved simulated containment and recovery workflows."""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import sanitize_text, verify_analyst_token
from app.models.sentinel import (
    AIRecommendation,
    NetworkConnection,
    NetworkNode,
    ResponseAction,
    SecurityIncident,
    utcnow,
)
from app.schemas.sentinel import ApprovalRequest, RejectionRequest, RecoveryRequest
from app.services.detection import append_timeline, audit, emit


def _token_actor(token: str | None, actor: str, note: str | None = None) -> str:
    verify_analyst_token(token)
    return sanitize_text(actor, 64, "actor")


def _get_incident(db: Session, incident_id: int) -> SecurityIncident:
    incident = db.get(SecurityIncident, incident_id)
    if not incident:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Incident not found")
    return incident


def _get_primary_recommendation(
    db: Session, incident_id: int, recommendation_id: int | None
) -> AIRecommendation:
    if recommendation_id:
        rec = db.get(AIRecommendation, recommendation_id)
        if not rec or rec.incident_id != incident_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Recommendation not found for this incident",
            )
        return rec
    rec = db.scalar(
        select(AIRecommendation)
        .where(AIRecommendation.incident_id == incident_id, AIRecommendation.action_type == "isolate_node")
        .order_by(AIRecommendation.priority)
    )
    if not rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No containment recommendation available")
    return rec


def approve_containment(db: Session, payload: ApprovalRequest) -> dict[str, Any]:
    actor = _token_actor(payload.approval_token, payload.actor)
    incident = _get_incident(db, payload.incident_id)
    if incident.status not in ("open", "investigating"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Containment cannot be approved while incident status is '{incident.status}'",
        )
    rec = _get_primary_recommendation(db, incident.id, payload.recommendation_id)
    if rec.action_type != "isolate_node":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Only the node isolation recommendation can be approved for simulated containment",
        )
    node = db.get(NetworkNode, incident.node_id)
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Affected node not found")

    note = sanitize_text(payload.note, 500, "note") if payload.note else "Simulated containment approved by analyst"
    action = ResponseAction(
        incident_id=incident.id,
        recommendation_id=rec.id,
        action_type="isolate_node",
        status="completed",
        actor=actor,
        approval_note=note,
        executed_at=utcnow(),
        details={"scope": "synthetic_environment", "node_code": node.code},
        result={
            "simulated": True,
            "node_status": "isolated",
            "connections_disabled": 0,
            "message": f"Simulated isolation applied to {node.code}; no real infrastructure changed.",
        },
    )
    db.add(action)

    node.status = "isolated"
    disabled = 0
    for conn in db.scalars(
        select(NetworkConnection).where(
            (NetworkConnection.source_id == node.id) | (NetworkConnection.target_id == node.id)
        )
    ).all():
        if conn.active:
            conn.active = False
            disabled += 1
    action.result["connections_disabled"] = disabled

    rec.approval_status = "approved"
    incident.status = "contained"
    incident.analyst_decision = "approved_containment"
    append_timeline(incident, "containment_approved", actor, note)
    append_timeline(
        incident,
        "simulated_containment",
        "response_engine",
        f"{node.code} isolated in synthetic topology; {disabled} simulated link(s) deactivated.",
    )
    audit(
        db,
        actor,
        "response.approve_containment",
        "security_incident",
        incident.incident_uid,
        details={"node_code": node.code, "recommendation_id": rec.id, "connections_disabled": disabled},
    )
    db.commit()

    emit("response", {"incident_id": incident.id, "action_type": "isolate_node", "status": "completed", "node_code": node.code}, "response")
    emit("node", {"node_id": node.id, "code": node.code, "status": "isolated", "risk_score": node.risk_score}, "node")
    emit("incident", {"id": incident.id, "incident_uid": incident.incident_uid, "status": "contained"}, "incident")
    return {
        "action": action,
        "incident": incident,
        "node": node,
        "message": action.result["message"],
    }


def reject_containment(db: Session, payload: RejectionRequest) -> dict[str, Any]:
    actor = _token_actor(payload.approval_token, payload.actor)
    incident = _get_incident(db, payload.incident_id)
    if incident.status not in ("open", "investigating"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Containment cannot be rejected while incident status is '{incident.status}'",
        )
    rec = _get_primary_recommendation(db, incident.id, payload.recommendation_id)
    reason = sanitize_text(payload.reason, 500, "reason")
    action = ResponseAction(
        incident_id=incident.id,
        recommendation_id=rec.id,
        action_type="isolate_node",
        status="rejected",
        actor=actor,
        approval_note=reason,
        executed_at=utcnow(),
        details={"scope": "synthetic_environment"},
        result={"simulated": True, "node_status_unchanged": True},
    )
    db.add(action)
    rec.approval_status = "rejected"
    incident.analyst_decision = "rejected_containment"
    append_timeline(incident, "containment_rejected", actor, reason)
    audit(
        db,
        actor,
        "response.reject_containment",
        "security_incident",
        incident.incident_uid,
        details={"reason": reason, "recommendation_id": rec.id},
    )
    db.commit()
    emit("response", {"incident_id": incident.id, "action_type": "isolate_node", "status": "rejected"}, "response")
    emit("incident", {"id": incident.id, "incident_uid": incident.incident_uid, "status": incident.status}, "incident")
    return {"action": action, "incident": incident, "message": "Containment rejected; no node state changed."}


def recover_node(db: Session, payload: RecoveryRequest) -> dict[str, Any]:
    actor = _token_actor(payload.approval_token, payload.actor)
    incident = _get_incident(db, payload.incident_id)
    if incident.status != "contained":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Recovery requires the incident to be in 'contained' state",
        )
    node = db.get(NetworkNode, incident.node_id)
    if not node:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Affected node not found")
    note = sanitize_text(payload.note, 500, "note") if payload.note else "Simulated recovery completed"
    action = ResponseAction(
        incident_id=incident.id,
        action_type="simulated_recovery",
        status="completed",
        actor=actor,
        approval_note=note,
        executed_at=utcnow(),
        details={"scope": "synthetic_environment", "node_code": node.code},
        result={"simulated": True, "node_status": "healthy", "message": f"Simulated recovery of {node.code} completed."},
    )
    db.add(action)
    node.status = "healthy"
    node.risk_score = min(node.risk_score, 8.0)
    restored = 0
    for conn in db.scalars(
        select(NetworkConnection).where(
            (NetworkConnection.source_id == node.id) | (NetworkConnection.target_id == node.id)
        )
    ).all():
        if not conn.active:
            conn.active = True
            restored += 1
    action.result["connections_restored"] = restored

    incident.status = "recovered"
    incident.closed_at = utcnow()
    append_timeline(incident, "recovery_completed", actor, f"{note}; {restored} simulated link(s) restored.")
    audit(
        db,
        actor,
        "response.recover_node",
        "security_incident",
        incident.incident_uid,
        details={"node_code": node.code, "connections_restored": restored},
    )
    db.commit()
    emit("response", {"incident_id": incident.id, "action_type": "simulated_recovery", "status": "completed"}, "response")
    emit("node", {"node_id": node.id, "code": node.code, "status": "healthy", "risk_score": node.risk_score}, "node")
    emit("incident", {"id": incident.id, "incident_uid": incident.incident_uid, "status": "recovered"}, "incident")
    return {"action": action, "incident": incident, "node": node, "message": action.result["message"]}


def list_response_actions(
    db: Session, incident_id: int | None = None, page: int = 1, page_size: int = 50
) -> tuple[list[ResponseAction], int]:
    query = select(ResponseAction)
    if incident_id:
        query = query.where(ResponseAction.incident_id == incident_id)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.scalars(query.order_by(ResponseAction.requested_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return list(rows), int(total)
