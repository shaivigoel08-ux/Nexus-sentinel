"""Simulated defensive response API (explicit analyst approval required)."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.schemas.sentinel import (
    ApprovalRequest,
    RecoveryRequest,
    RejectionRequest,
    ResponseActionOut,
)
from app.services.queries import paginate
from app.services.response import approve_containment, list_response_actions, recover_node, reject_containment

router = APIRouter(prefix="/response", tags=["response"])


@router.post("/approve")
def approve(request: ApprovalRequest, db: Session = Depends(get_db)):
    outcome = approve_containment(db, request)
    return {
        "message": outcome["message"],
        "action": ResponseActionOut.model_validate(outcome["action"]).model_dump(mode="json"),
        "incident_id": outcome["incident"].id,
        "incident_status": outcome["incident"].status,
        "node_code": outcome["node"].code,
        "node_status": outcome["node"].status,
        "simulated": True,
    }


@router.post("/reject")
def reject(request: RejectionRequest, db: Session = Depends(get_db)):
    outcome = reject_containment(db, request)
    return {
        "message": outcome["message"],
        "action": ResponseActionOut.model_validate(outcome["action"]).model_dump(mode="json"),
        "incident_id": outcome["incident"].id,
        "incident_status": outcome["incident"].status,
        "simulated": True,
    }


@router.post("/recover")
def recover(request: RecoveryRequest, db: Session = Depends(get_db)):
    outcome = recover_node(db, request)
    return {
        "message": outcome["message"],
        "action": ResponseActionOut.model_validate(outcome["action"]).model_dump(mode="json"),
        "incident_id": outcome["incident"].id,
        "incident_status": outcome["incident"].status,
        "node_code": outcome["node"].code,
        "node_status": outcome["node"].status,
        "simulated": True,
    }


@router.get("/actions")
def actions(
    incident_id: Optional[int] = Query(default=None, ge=1),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    rows, total = list_response_actions(db, incident_id=incident_id, page=page, page_size=page_size)
    return {
        "items": [ResponseActionOut.model_validate(r).model_dump(mode="json") for r in rows],
        "pagination": paginate(total, page, page_size),
    }
