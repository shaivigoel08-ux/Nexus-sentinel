"""Synthetic telemetry API."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import verify_analyst_token
from app.database.session import get_db
from app.models.sentinel import NetworkNode, TelemetryDataset, TelemetryEvent
from app.schemas.sentinel import TelemetryEventOut, TelemetryGenerateRequest
from app.services.queries import paginate, telemetry_list_to_out
from app.services.telemetry import (
    SCENARIOS,
    generate_and_persist_dataset,
    generate_phase3_campaign,
    generate_telemetry_batch,
    telemetry_stats,
)
from app.telemetry_engine.anomalies import ANOMALY_CATEGORIES
from app.telemetry_engine.campaigns import CAMPAIGN_DEFINITIONS, CampaignConfig, CampaignConfigError
from app.telemetry_engine.datasets import MAX_DATASET_EVENTS, DatasetConfig, DatasetValidationError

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


class DatasetGenerateRequest(BaseModel):
    name: str = Field(default="nexus-sentinel-dataset", min_length=2, max_length=120)
    seed: int = Field(default=42, ge=0, le=2**31 - 1)
    normal_count: int = Field(default=25, ge=0, le=MAX_DATASET_EVENTS)
    anomaly_counts: dict[str, int] = Field(default_factory=dict)
    intensity: float = Field(default=1.8, ge=0.5, le=5.0)


class CampaignGenerateRequest(BaseModel):
    scenario_id: str = Field(default="multi_stage_apt_campaign", min_length=3, max_length=64)
    source_node_code: Optional[str] = Field(default=None, max_length=32)
    target_node_code: Optional[str] = Field(default=None, max_length=32)
    seed: int = Field(default=42, ge=0, le=2**31 - 1)
    max_events: int = Field(default=40, ge=1, le=500)
    intensity: float = Field(default=1.8, ge=0.5, le=5.0)


@router.get("/datasets")
def list_datasets(
    page: int = Query(default=1, ge=1, le=100),
    page_size: int = Query(default=20, ge=1, le=100),
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    verify_analyst_token(x_analyst_token)
    total = db.scalar(select(func.count(TelemetryDataset.id))) or 0
    rows = list(
        db.scalars(
            select(TelemetryDataset)
            .order_by(TelemetryDataset.created_at.desc(), TelemetryDataset.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return {
        "items": [
            {
                "dataset_uid": d.dataset_uid,
                "name": d.name,
                "generator_version": d.generator_version,
                "schema_version": d.schema_version,
                "seed": d.seed,
                "event_count": d.event_count,
                "label_distribution": d.label_distribution,
                "created_at": d.created_at.isoformat() if d.created_at else None,
            }
            for d in rows
        ],
        "pagination": paginate(total, page, page_size),
    }


@router.post("/datasets/generate")
def generate_dataset_endpoint(
    request: DatasetGenerateRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    verify_analyst_token(x_analyst_token)
    for cat in request.anomaly_counts:
        if cat not in ANOMALY_CATEGORIES:
            raise HTTPException(status_code=422, detail=f"Unsupported anomaly category: {cat}")
    try:
        cfg = DatasetConfig(
            name=request.name,
            seed=request.seed,
            normal_count=request.normal_count,
            anomaly_counts=request.anomaly_counts,
            intensity=request.intensity,
        )
        return generate_and_persist_dataset(db, cfg)
    except (DatasetValidationError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/campaigns/generate")
def generate_campaign_endpoint(
    request: CampaignGenerateRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    verify_analyst_token(x_analyst_token)
    if request.scenario_id not in CAMPAIGN_DEFINITIONS:
        raise HTTPException(status_code=422, detail=f"Unsupported campaign scenario_id: {request.scenario_id}")
    src_id = None
    dst_id = None
    if request.source_node_code:
        src_id = db.scalar(select(NetworkNode.id).where(NetworkNode.code == request.source_node_code))
        if src_id is None:
            raise HTTPException(status_code=404, detail=f"Unknown source_node_code: {request.source_node_code}")
    if request.target_node_code:
        dst_id = db.scalar(select(NetworkNode.id).where(NetworkNode.code == request.target_node_code))
        if dst_id is None:
            raise HTTPException(status_code=404, detail=f"Unknown target_node_code: {request.target_node_code}")
    try:
        return generate_phase3_campaign(
            db,
            CampaignConfig(
                scenario_id=request.scenario_id,
                source_node_id=src_id,
                target_node_id=dst_id,
                seed=request.seed,
                max_events=request.max_events,
                intensity=request.intensity,
            ),
        )
    except (CampaignConfigError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
