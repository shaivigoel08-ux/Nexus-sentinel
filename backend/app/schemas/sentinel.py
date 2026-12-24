"""API request and response contracts for NEXUS SENTINEL v1."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator

Severity = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
NodeStatus = Literal["healthy", "suspicious", "isolated", "recovering"]
IncidentStatus = Literal["open", "investigating", "contained", "recovered", "dismissed"]
SimulationStatus = Literal["idle", "running", "paused", "completed"]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class HealthResponse(BaseModel):
    status: str
    app_name: str
    version: str
    environment: str
    database: dict[str, Any]
    ml_model: dict[str, Any]
    simulation_status: str
    synthetic_environment: bool = True
    timestamp: datetime


class Pagination(BaseModel):
    total: int
    page: int
    page_size: int
    pages: int


class NetworkNodeOut(ORMModel):
    id: int
    code: str
    name: str
    node_type: str
    status: str
    zone: str
    criticality: int
    exposure: float
    synthetic_ip: str
    risk_score: float
    tier: int
    updated_at: datetime
    connection_count: int = 0
    open_incident_count: int = 0


class NetworkConnectionOut(ORMModel):
    id: int
    source_id: int
    target_id: int
    source_code: str
    target_code: str
    link_type: str
    bandwidth_mbps: int
    latency_ms: float
    active: bool


class TopologyResponse(BaseModel):
    nodes: list[NetworkNodeOut]
    connections: list[NetworkConnectionOut]
    generated_at: datetime


class TelemetryEventOut(ORMModel):
    id: int
    event_uid: str
    timestamp: datetime
    source_node_id: int
    source_code: str
    destination_node_id: Optional[int]
    destination_code: Optional[str]
    traffic_bytes: float
    connection_frequency: float
    failed_connections: float
    auth_failures: float
    cpu_utilization: float
    memory_utilization: float
    packet_loss_pct: float
    bytes_out_ratio: float
    duration_ms: float
    protocol: str
    scenario_tag: str
    synthetic_label: str


class TelemetryGenerateRequest(BaseModel):
    count: int = Field(default=10, ge=1, le=100)
    scenario: str = Field(default="normal", max_length=64)
    target_node_code: Optional[str] = Field(default=None, max_length=32)
    seed: Optional[int] = Field(default=None, ge=0, le=2**31 - 1)

    @field_validator("scenario")
    @classmethod
    def validate_scenario(cls, v: str) -> str:
        allowed = {
            "normal",
            "credential_storm",
            "exfiltration_surge",
            "resource_hijack",
            "network_flood",
            "packet_loss_anomaly",
        }
        if v not in allowed:
            raise ValueError(f"scenario must be one of {sorted(allowed)}")
        return v


class ThreatDetectionOut(ORMModel):
    id: int
    detection_uid: str
    telemetry_event_id: int
    node_id: int
    node_code: str = ""
    node_name: str = ""
    detected_at: datetime
    model_name: str
    model_version: str
    anomaly_score: float
    threshold: float
    confidence: float
    confidence_definition: str
    is_anomaly: bool
    threat_category: str
    severity: str
    explanation: str
    classification_reason: str
    feature_contributions: dict[str, Any]
    incident_id: Optional[int] = None


class IncidentTimelineEntry(BaseModel):
    timestamp: datetime
    event: str
    actor: str
    detail: str


class SecurityIncidentOut(ORMModel):
    id: int
    incident_uid: str
    title: str
    node_id: int
    node_code: str = ""
    node_name: str = ""
    node_status: str = ""
    detection_id: int
    simulation_session_id: Optional[int]
    severity: str
    status: str
    risk_score: float
    analyst_decision: Optional[str]
    timeline: list[dict[str, Any]]
    created_at: datetime
    updated_at: datetime
    closed_at: Optional[datetime]
    threat_category: Optional[str] = None
    anomaly_score: Optional[float] = None


class IncidentPatchRequest(BaseModel):
    status: Optional[IncidentStatus] = None
    analyst_decision: Optional[str] = Field(default=None, max_length=200)


class RiskAssessmentOut(ORMModel):
    id: int
    incident_id: int
    node_id: int
    risk_score: float
    risk_category: str
    explanation: str
    evidence: list[dict[str, Any]]
    assessed_at: datetime


class AIRecommendationOut(ORMModel):
    id: int
    incident_id: int
    title: str
    action_type: str
    rationale: str
    expected_impact: str
    priority: int
    confidence: float
    approval_status: str
    created_at: datetime


class IntelligenceAssessmentResponse(BaseModel):
    incident: SecurityIncidentOut
    assessment: RiskAssessmentOut
    summary: str
    threat_classification: str
    severity: str
    risk_score: float
    evidence: list[dict[str, Any]]
    potential_business_impact: str
    recommendations: list[AIRecommendationOut]
    recovery_recommendations: list[str]
    confidence: float
    confidence_definition: str
    explanation_source: Literal["deterministic", "llm"]
    simulation_notice: str
    approval_status: str


class ResponseActionOut(ORMModel):
    id: int
    incident_id: int
    recommendation_id: Optional[int]
    action_type: str
    status: str
    actor: str
    approval_note: Optional[str]
    requested_at: datetime
    executed_at: Optional[datetime]
    details: dict[str, Any]
    result: dict[str, Any]


class ApprovalRequest(BaseModel):
    incident_id: int = Field(ge=1)
    recommendation_id: Optional[int] = Field(default=None, ge=1)
    approval_token: Optional[str] = Field(default=None, max_length=256)
    actor: str = Field(default="soc-analyst", min_length=2, max_length=64)
    note: Optional[str] = Field(default=None, max_length=500)


class RejectionRequest(BaseModel):
    incident_id: int = Field(ge=1)
    recommendation_id: Optional[int] = Field(default=None, ge=1)
    approval_token: Optional[str] = Field(default=None, max_length=256)
    actor: str = Field(default="soc-analyst", min_length=2, max_length=64)
    reason: str = Field(default="Containment not approved after review", min_length=3, max_length=500)


class RecoveryRequest(BaseModel):
    incident_id: int = Field(ge=1)
    approval_token: Optional[str] = Field(default=None, max_length=256)
    actor: str = Field(default="soc-analyst", min_length=2, max_length=64)
    note: Optional[str] = Field(default=None, max_length=500)


class SimulationStartRequest(BaseModel):
    scenario: str = Field(default="credential_storm", max_length=64)
    target_node_code: Optional[str] = Field(default=None, max_length=32)
    seed: int = Field(default=42, ge=0, le=2**31 - 1)

    @field_validator("scenario")
    @classmethod
    def validate_scenario(cls, v: str) -> str:
        allowed = {"credential_storm", "exfiltration_surge", "resource_hijack", "network_flood", "packet_loss_anomaly"}
        if v not in allowed:
            raise ValueError(f"scenario must be one of {sorted(allowed)}")
        return v


class SimulationStatusOut(ORMModel):
    id: int
    session_uid: str
    name: str
    status: str
    scenario: str
    target_node_code: Optional[str]
    seed: int
    started_at: Optional[datetime]
    paused_at: Optional[datetime]
    ended_at: Optional[datetime]
    events_processed: int
    detections_created: int
    incidents_created: int
    tick_seconds: float
    active_incidents: int = 0
    isolated_nodes: int = 0
    synthetic_environment: bool = True


class DashboardOverviewResponse(BaseModel):
    total_nodes: int
    healthy_nodes: int
    suspicious_nodes: int
    isolated_nodes: int
    recovering_nodes: int
    active_incidents: int
    critical_incidents: int
    total_detections: int
    anomalous_detections: int
    total_telemetry_events: int
    network_health_score: float
    avg_risk_score: float
    simulation_status: str
    simulation_scenario: str
    model_version: str
    severity_distribution: dict[str, int]
    recent_events: list[dict[str, Any]]
    recent_incidents: list[SecurityIncidentOut]
    threat_activity: list[dict[str, Any]]
    generated_at: datetime


class AnalyticsOverviewResponse(BaseModel):
    total_nodes: int
    total_telemetry_events: int
    total_detections: int
    total_incidents: int
    resolved_incidents: int
    resolution_rate: float
    network_health_score: float
    mean_detection_confidence: float
    severity_distribution: list[dict[str, Any]]
    threat_trends: list[dict[str, Any]]
    top_risk_nodes: list[dict[str, Any]]
    category_distribution: list[dict[str, Any]]
    network_health_history: list[dict[str, Any]]
    response_performance: dict[str, Any]
    generated_at: datetime
