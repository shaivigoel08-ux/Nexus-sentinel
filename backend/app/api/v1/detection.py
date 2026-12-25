"""ML threat detection API."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.sentinel import ThreatDetection
from app.schemas.sentinel import ThreatDetectionOut
from app.services.queries import detection_to_out, detections_to_out, paginate

router = APIRouter(prefix="/detection", tags=["detection"])


@router.get("/threats")
def list_threats(
    severity: Optional[str] = Query(default=None, max_length=16),
    category: Optional[str] = Query(default=None, max_length=64),
    node_code: Optional[str] = Query(default=None, max_length=32),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    from app.models.sentinel import NetworkNode

    query = select(ThreatDetection)
    if severity:
        query = query.where(ThreatDetection.severity == severity.upper())
    if category:
        query = query.where(ThreatDetection.threat_category == category)
    if node_code:
        node = db.scalar(select(NetworkNode).where(NetworkNode.code == node_code))
        if not node:
            raise HTTPException(status_code=404, detail="Node not found")
        query = query.where(ThreatDetection.node_id == node.id)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(ThreatDetection.detected_at.desc()).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    return {
        "items": [item.model_dump(mode="json") for item in detections_to_out(db, rows)],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/stats")
def detection_stats(db: Session = Depends(get_db)):
    from app.ml.detector import get_detector

    total = db.scalar(select(func.count(ThreatDetection.id))) or 0
    rows = db.query(ThreatDetection.severity, func.count(ThreatDetection.id)).group_by(ThreatDetection.severity).all()
    mean_score = db.scalar(select(func.avg(ThreatDetection.anomaly_score))) or 0.0
    return {
        "total_detections": total,
        "severity_distribution": {level: 0 for level in ("LOW", "MEDIUM", "HIGH", "CRITICAL")}
        | {level: int(count) for level, count in rows},
        "mean_anomaly_score": round(float(mean_score), 4),
        "model": get_detector().metadata(),
        "synthetic_only": True,
    }


@router.get("/threats/{threat_id}", response_model=ThreatDetectionOut)
def get_threat(threat_id: int, db: Session = Depends(get_db)):
    detection = db.get(ThreatDetection, threat_id)
    if not detection:
        raise HTTPException(status_code=404, detail="Threat detection not found")
    return detection_to_out(db, detection)
