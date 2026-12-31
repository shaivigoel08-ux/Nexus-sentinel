"""Pydantic v2 schemas for Phase 5 Threat Intelligence, Incidents, Response & Audit."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class ThreatSourceCreate(BaseModel):
    name: str = Field(min_length=2, max_length=128)
    provider_type: Literal["internal", "osint", "feed", "mock_external"] = "internal"
    reliability_score: float = Field(default=0.75, ge=0.0, le=1.0)
    enabled: bool = True
    description: Optional[str] = Field(default=None, max_length=500)


class ThreatSourceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    source_uid: str
    name: str
    provider_type: str
    reliability_score: float
    enabled: bool
    description: Optional[str]
    created_at: datetime


class IOCIn(BaseModel):
    ioc_type: Literal["ipv4", "ipv6", "domain", "url", "md5", "sha1", "sha256"]
    value: str = Field(min_length=1, max_length=1024)
    source_name: str = Field(default="default-local-feed", min_length=2, max_length=128)
    confidence: float = Field(default=0.7, ge=0.0, le=1.0)
    severity: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "MEDIUM"
    status: Literal["active", "inactive", "expired", "revoked"] = "active"
    tags: list[str] = Field(default_factory=list, max_length=20)
    expires_at: Optional[datetime] = None


class BulkIOCIngestRequest(BaseModel):
    indicators: list[IOCIn] = Field(min_length=1, max_length=500)


class ThreatIndicatorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    indicator_uid: str
    source_id: int
    ioc_type: str
    raw_value: str
    normalized_value: str
    status: str
    confidence: float
    severity: str
    tags_json: list[str]
    provenance_json: list[dict[str, Any]]
    first_seen: datetime
    last_seen: datetime
    expires_at: Optional[datetime]


class IOCStatusUpdateRequest(BaseModel):
    status: Literal["active", "inactive", "expired", "revoked"]


class CorrelationRequest(BaseModel):
    detection_id: Optional[int] = Field(default=None, ge=1)
    telemetry_event_id: Optional[int] = Field(default=None, ge=1)
    node_id: Optional[int] = Field(default=None, ge=1)
    source_ip: Optional[str] = Field(default=None, max_length=256)
    destination_ip: Optional[str] = Field(default=None, max_length=256)
    domain: Optional[str] = Field(default=None, max_length=256)
    url: Optional[str] = Field(default=None, max_length=1024)
    file_hash: Optional[str] = Field(default=None, max_length=128)
    anomaly_score: float = Field(default=0.5, ge=0.0, le=1.0)


class Phase5IncidentCreate(BaseModel):
    title: str = Field(min_length=3, max_length=256)
    description: str = Field(default="", max_length=2000)
    severity: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "MEDIUM"
    priority: Literal["P1", "P2", "P3", "P4"] = "P3"
    risk_score: float = Field(default=50.0, ge=0.0, le=100.0)
    source_node_id: Optional[int] = Field(default=None, ge=1)
    correlation_id: Optional[int] = Field(default=None, ge=1)
    detection_id: Optional[int] = Field(default=None, ge=1)
    dedupe_key: Optional[str] = Field(default=None, max_length=256)


class Phase5IncidentTransitionRequest(BaseModel):
    new_status: Literal[
        "NEW",
        "TRIAGED",
        "INVESTIGATING",
        "CONTAINMENT_PENDING",
        "CONTAINED",
        "RECOVERY",
        "RESOLVED",
        "CLOSED",
    ]
    note: Optional[str] = Field(default=None, max_length=500)


class Phase5IncidentAssignRequest(BaseModel):
    assigned_to: str = Field(min_length=1, max_length=128)


class Phase5IncidentNoteRequest(BaseModel):
    note: str = Field(min_length=1, max_length=1000)


class Phase5ResponseRequest(BaseModel):
    incident_id: int = Field(ge=1)
    action_type: Literal[
        "block_ioc",
        "isolate_node",
        "disable_account",
        "increase_monitoring",
        "quarantine_asset",
        "denylist_ioc",
    ]
    target_ref: str = Field(min_length=1, max_length=256)
    idempotency_key: str = Field(min_length=4, max_length=128)
    parameters: dict[str, Any] = Field(default_factory=dict)


class Phase5ResponseDecisionRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)
    simulate_failure: bool = False


class PipelineProcessRequest(BaseModel):
    features: Optional[dict[str, Any]] = None
    anomaly_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    node_id: Optional[int] = Field(default=None, ge=1)
    node_type: Optional[str] = Field(default=None, max_length=64)
    timestamp_utc: Optional[str] = Field(default=None, max_length=64)
    detection_id: Optional[int] = Field(default=None, ge=1)
    telemetry_event_id: Optional[int] = Field(default=None, ge=1)
    source_ip: Optional[str] = Field(default=None, max_length=256)
    destination_ip: Optional[str] = Field(default=None, max_length=256)
    domain: Optional[str] = Field(default=None, max_length=256)
    url: Optional[str] = Field(default=None, max_length=1024)
    file_hash: Optional[str] = Field(default=None, max_length=128)
