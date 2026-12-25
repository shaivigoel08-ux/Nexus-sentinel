"""Synthetic telemetry API."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.sentinel import TelemetryEvent
from app.schemas.sentinel import TelemetryEventOut, TelemetryGenerateRequest
from app.services.queries import paginate, telemetry_list_to_out
from app.services.telemetry import SCENARIOS, generate_telemetry_batch, telemetry_stats

router = APIRouter(prefix="/telemetry", tags=["telemetry"])


@router.get("/events")
def list_events(
    node_code: Optional[str] = Query(default=None, max_length=32),
    scenario: Optional[str] = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1, le=500),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    from app.models.sentinel import NetworkNode

    query = select(TelemetryEvent)
    if node_code:
        node = db.scalar(select(NetworkNode).where(NetworkNode.code == node_code))
        if not node:
            raise HTTPException(status_code=404, detail="Node not found")
        query = query.where(TelemetryEvent.source_node_id == node.id)
    if scenario:
        query = query.where(TelemetryEvent.scenario_tag == scenario)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(TelemetryEvent.timestamp.desc()).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    return {
        "items": [item.model_dump(mode="json") for item in telemetry_list_to_out(db, rows)],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/stats")
def stats(db: Session = Depends(get_db)):
    return telemetry_stats(db)


@router.post("/generate")
def generate(request: TelemetryGenerateRequest, db: Session = Depends(get_db)):
    try:
        return generate_telemetry_batch(
            db,
            count=request.count,
            scenario=request.scenario,
            target_node_code=request.target_node_code,
            seed=request.seed,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
