"""SQLAlchemy 2.0 models for Phase 5 Threat Intelligence, Incidents, Response & Audit."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Index, Integer, JSON, String, Text, event
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ThreatIntelSource(Base):
    __tablename__ = "ti_sources"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    provider_type: Mapped[str] = mapped_column(String(32), default="internal", nullable=False)
    reliability_score: Mapped[float] = mapped_column(Float, default=0.75, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class ThreatIndicator(Base):
    __tablename__ = "ti_indicators"
    __table_args__ = (
        Index("ix_ti_indicators_type_norm", "ioc_type", "normalized_value"),
        Index("ix_ti_indicators_status_expires", "status", "expires_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    indicator_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("ti_sources.id", ondelete="RESTRICT"), nullable=False, index=True)
    ioc_type: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    raw_value: Mapped[str] = mapped_column(String(1024), nullable=False)
    normalized_value: Mapped[str] = mapped_column(String(1024), nullable=False, index=True)
    dedupe_key: Mapped[str] = mapped_column(String(1056), unique=True, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False, index=True)
    confidence: Mapped[float] = mapped_column(Float, default=0.7, nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="MEDIUM", nullable=False, index=True)
    tags_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    provenance_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class IOCEnrichmentRecord(Base):
    __tablename__ = "ti_enrichments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    enrichment_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    indicator_id: Mapped[int] = mapped_column(ForeignKey("ti_indicators.id", ondelete="CASCADE"), nullable=False, index=True)
    adapter_name: Mapped[str] = mapped_column(String(64), nullable=False)
    is_simulated: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    normalized_confidence: Mapped[float] = mapped_column(Float, default=0.5, nullable=False)
    freshness_status: Mapped[str] = mapped_column(String(16), default="fresh", nullable=False)
    related_iocs_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    threat_actors_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    campaigns_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    raw_context_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    enriched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class ThreatCorrelation(Base):
    __tablename__ = "ti_correlations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    correlation_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    indicator_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ti_indicators.id", ondelete="SET NULL"), nullable=True, index=True)
    detection_id: Mapped[Optional[int]] = mapped_column(ForeignKey("threat_detections.id", ondelete="SET NULL"), nullable=True, index=True)
    telemetry_event_id: Mapped[Optional[int]] = mapped_column(ForeignKey("telemetry_events.id", ondelete="SET NULL"), nullable=True, index=True)
    node_id: Mapped[Optional[int]] = mapped_column(ForeignKey("network_nodes.id", ondelete="SET NULL"), nullable=True, index=True)
    match_type: Mapped[str] = mapped_column(String(32), default="no_match", nullable=False, index=True)
    matched_field: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    matched_value: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    correlation_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="new", nullable=False, index=True)
    evidence_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    explanation: Mapped[str] = mapped_column(Text, default="", nullable=False)
    dedupe_key: Mapped[str] = mapped_column(String(256), unique=True, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class Phase5Incident(Base):
    __tablename__ = "p5_incidents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    incident_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    dedupe_key: Mapped[Optional[str]] = mapped_column(String(256), unique=True, nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="MEDIUM", nullable=False, index=True)
    priority: Mapped[str] = mapped_column(String(8), default="P3", nullable=False, index=True)
    risk_score: Mapped[float] = mapped_column(Float, default=50.0, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="NEW", nullable=False, index=True)
    assigned_to: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    source_node_id: Mapped[Optional[int]] = mapped_column(ForeignKey("network_nodes.id", ondelete="SET NULL"), nullable=True, index=True)
    correlation_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ti_correlations.id", ondelete="SET NULL"), nullable=True, index=True)
    detection_id: Mapped[Optional[int]] = mapped_column(ForeignKey("threat_detections.id", ondelete="SET NULL"), nullable=True, index=True)
    related_incident_ids_json: Mapped[list[int]] = mapped_column(JSON, default=list, nullable=False)
    evidence_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    notes_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    timeline_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)
    contained_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class Phase5Assessment(Base):
    __tablename__ = "p5_assessments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    assessment_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    incident_id: Mapped[int] = mapped_column(ForeignKey("p5_incidents.id", ondelete="CASCADE"), nullable=False, index=True)
    risk_score: Mapped[float] = mapped_column(Float, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    priority: Mapped[str] = mapped_column(String(8), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    missing_evidence_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    recommendations_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    alternative_recommendations_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    mitre_techniques_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    is_deterministic: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    llm_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class Phase5ResponseExecution(Base):
    __tablename__ = "p5_response_executions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    execution_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    incident_id: Mapped[int] = mapped_column(ForeignKey("p5_incidents.id", ondelete="CASCADE"), nullable=False, index=True)
    action_type: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    risk_level: Mapped[str] = mapped_column(String(16), default="MEDIUM", nullable=False)
    target_ref: Mapped[str] = mapped_column(String(256), nullable=False)
    parameters_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="PENDING_APPROVAL", nullable=False, index=True)
    simulated: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    requested_by: Mapped[str] = mapped_column(String(128), nullable=False)
    approved_by: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    rejected_by: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    before_state_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    after_state_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    outcome_message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    decided_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    executed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    rolled_back_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class Phase5AuditEvent(Base):
    __tablename__ = "p5_audit_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    actor: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    object_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    object_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    outcome: Mapped[str] = mapped_column(String(32), default="success", nullable=False)
    details_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


@event.listens_for(Phase5AuditEvent, "before_update")
def _prevent_audit_update(_mapper, _connection, _target) -> None:
    raise ValueError("Phase5AuditEvent records are append-only and cannot be updated.")


@event.listens_for(Phase5AuditEvent, "before_delete")
def _prevent_audit_delete(_mapper, _connection, _target) -> None:
    raise ValueError("Phase5AuditEvent records are append-only and cannot be deleted.")
