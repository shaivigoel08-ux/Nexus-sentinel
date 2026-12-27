"""Phase 8 authenticated integration API bridging Phase 3 telemetry to Phase 5 pipeline."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import verify_analyst_token
from app.database.session import get_db
from app.services.phase8_integration.models import Phase8IntegrationRecord
from app.services.phase8_integration.orchestrator import (
    CampaignIntegrationService,
    IntegrationConflictError,
    _record_to_out,
)
from app.services.phase8_integration.schemas import (
    CampaignProcessOut,
    CampaignStatusOut,
    IntegrationRecordOut,
    ProcessCampaignRequest,
    ProcessEventRequest,
)

router = APIRouter(prefix="/phase8", tags=["phase8-integration"])
_service = CampaignIntegrationService()


def _require_analyst(x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token")) -> str:
    return verify_analyst_token(x_analyst_token)


@router.post("/events/{event_id}/process", response_model=IntegrationRecordOut)
def process_persisted_event(
    event_id: int,
    payload: ProcessEventRequest | None = None,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    req = payload or ProcessEventRequest()
    overrides = {
        "source_ip": req.source_ip,
        "destination_ip": req.destination_ip,
        "domain": req.domain,
        "url": req.url,
        "file_hash": req.file_hash,
    }
    try:
        out = _service.process_event(
            db,
            event_id,
            processing_scope=req.processing_scope,
            overrides=overrides,
            actor=actor,
        )
        db.commit()
        return out
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except IntegrationConflictError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/campaigns/{campaign_uid}/process", response_model=CampaignProcessOut)
def process_persisted_campaign(
    campaign_uid: str,
    payload: ProcessCampaignRequest | None = None,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    req = payload or ProcessCampaignRequest()
    overrides = {"source_ip": req.source_ip, "destination_ip": req.destination_ip}
    try:
        out = _service.process_campaign(
            db,
            campaign_uid,
            processing_scope=req.processing_scope,
            limit=req.limit,
            offset=req.offset,
            overrides=overrides,
            actor=actor,
        )
        db.commit()
        return out
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except IntegrationConflictError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/campaigns/{campaign_uid}/status", response_model=CampaignStatusOut)
def get_campaign_processing_status(
    campaign_uid: str,
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    return _service.campaign_status(db, campaign_uid)


@router.get("/records")
def list_integration_records(
    campaign_uid: Optional[str] = Query(default=None, max_length=48),
    status_filter: Optional[str] = Query(default=None, alias="status", max_length=32),
    page: int = Query(default=1, ge=1, le=500),
    page_size: int = Query(default=25, ge=1, le=100),
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    q = select(Phase8IntegrationRecord)
    if campaign_uid:
        q = q.where(Phase8IntegrationRecord.campaign_uid == campaign_uid)
    if status_filter:
        q = q.where(Phase8IntegrationRecord.status == status_filter)
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    rows = list(
        db.scalars(
            q.order_by(Phase8IntegrationRecord.created_at.desc(), Phase8IntegrationRecord.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return {
        "items": [_record_to_out(r).model_dump(mode="json") for r in rows],
        "total": int(total),
        "page": page,
        "page_size": page_size,
        "has_next": (page * page_size) < int(total),
    }


@router.post("/records/{processing_uid}/retry", response_model=IntegrationRecordOut)
def retry_integration_record(
    processing_uid: str,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        out = _service.retry_record(db, processing_uid, actor=actor)
        db.commit()
        return out
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except IntegrationConflictError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
