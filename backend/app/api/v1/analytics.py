"""Threat Intelligence Analytics API."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.schemas.sentinel import AnalyticsOverviewResponse
from app.services.analytics import build_analytics_overview

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _filters(hours, severity, category):
    if severity and severity.upper() not in ("LOW", "MEDIUM", "HIGH", "CRITICAL"):
        from fastapi import HTTPException

        raise HTTPException(status_code=422, detail="Invalid severity filter")
    return hours, severity.upper() if severity else None, category


@router.get("/overview", response_model=AnalyticsOverviewResponse)
def analytics_overview(
    hours: Optional[int] = Query(default=None, ge=1, le=720),
    severity: Optional[str] = Query(default=None, max_length=16),
    category: Optional[str] = Query(default=None, max_length=64),
    db: Session = Depends(get_db),
):
    return build_analytics_overview(db, *_filters(hours, severity, category))


@router.get("/threat-trends")
def threat_trends(
    hours: Optional[int] = Query(default=None, ge=1, le=720),
    severity: Optional[str] = Query(default=None, max_length=16),
    category: Optional[str] = Query(default=None, max_length=64),
    db: Session = Depends(get_db),
):
    return {"items": build_analytics_overview(db, *_filters(hours, severity, category))["threat_trends"]}


@router.get("/severity-distribution")
def severity_distribution(
    hours: Optional[int] = Query(default=None, ge=1, le=720),
    severity: Optional[str] = Query(default=None, max_length=16),
    category: Optional[str] = Query(default=None, max_length=64),
    db: Session = Depends(get_db),
):
    return {"items": build_analytics_overview(db, *_filters(hours, severity, category))["severity_distribution"]}


@router.get("/top-risk-nodes")
def top_risk_nodes(
    hours: Optional[int] = Query(default=None, ge=1, le=720),
    severity: Optional[str] = Query(default=None, max_length=16),
    category: Optional[str] = Query(default=None, max_length=64),
    db: Session = Depends(get_db),
):
    return {"items": build_analytics_overview(db, *_filters(hours, severity, category))["top_risk_nodes"]}


@router.get("/health-history")
def health_history(db: Session = Depends(get_db)):
    return {"items": build_analytics_overview(db)["network_health_history"]}


@router.get("/response-performance")
def response_performance(db: Session = Depends(get_db)):
    return build_analytics_overview(db)["response_performance"]
