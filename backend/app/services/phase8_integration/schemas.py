"""Typed Pydantic schemas for Phase 8 integration API and observable mapping."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, Field


class ObservableTelemetryInput(BaseModel):
    """Strictly observable ML feature contract (excludes all ground-truth fields)."""

    traffic_bytes: float
    connection_frequency: float
    failed_connections: float
    auth_failures: float
    cpu_utilization: float
    memory_utilization: float
    packet_loss_pct: float
    bytes_out_ratio: float


class ProcessEventRequest(BaseModel):
    processing_scope: str = Field(default="default", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.:-]+$")
    source_ip: Optional[str] = Field(default=None, max_length=64)
    destination_ip: Optional[str] = Field(default=None, max_length=64)
    domain: Optional[str] = Field(default=None, max_length=253)
    url: Optional[str] = Field(default=None, max_length=512)
    file_hash: Optional[str] = Field(default=None, max_length=128)


class ProcessCampaignRequest(BaseModel):
    processing_scope: str = Field(default="default", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.:-]+$")
    limit: int = Field(default=40, ge=1, le=200)
    offset: int = Field(default=0, ge=0)
    source_ip: Optional[str] = Field(default=None, max_length=64)
    destination_ip: Optional[str] = Field(default=None, max_length=64)


class IntegrationRecordOut(BaseModel):
    processing_uid: str
    idempotency_key: str
    processing_scope: str
    telemetry_event_id: int
    event_uid: str
    campaign_uid: Optional[str] = None
    status: str
    duplicate: bool = False
    attempt_count: int
    duration_ms: Optional[float] = None
    error_category: Optional[str] = None
    error_message: Optional[str] = None
    ml_anomaly_score: Optional[float] = None
    ml_risk_band: Optional[str] = None
    ml_is_anomaly: Optional[bool] = None
    correlation_uids: list[str] = Field(default_factory=list)
    incident_uids: list[str] = Field(default_factory=list)
    assessment_uids: list[str] = Field(default_factory=list)
    provenance: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
    updated_at: datetime
    completed_at: Optional[datetime] = None


class CampaignProcessOut(BaseModel):
    campaign_uid: str
    processing_scope: str
    offset: int = 0
    limit: int = 40
    selected_count: int = 0
    total_events_found: int
    total_campaign_events: int = 0
    processed_count: int
    completed_count: int
    duplicate_count: int
    failed_count: int
    retryable_failure_count: int
    has_more: bool = False
    next_offset: Optional[int] = None
    page_completed: bool = False
    campaign_completed: bool = False
    campaign_status_summary: str = "incomplete"
    records: list[IntegrationRecordOut] = Field(default_factory=list)


class CampaignStatusOut(BaseModel):
    campaign_uid: str
    total_telemetry_events: int
    total_records: int
    completed_count: int
    failed_count: int
    retryable_failure_count: int
    processing_count: int
    pending_count: int = 0
    campaign_completed: bool = False
    unique_incidents: list[str] = Field(default_factory=list)
