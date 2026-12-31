"""Synthetic network, telemetry, detection, intelligence and response models."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    role: Mapped[str] = mapped_column(String(32), default="analyst", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    audit_logs: Mapped[list["AuditLog"]] = relationship(back_populates="user")


class Department(Base):
    __tablename__ = "departments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    business_unit: Mapped[str] = mapped_column(String(120), nullable=False)
    owner_name: Mapped[str] = mapped_column(String(120), nullable=False)
    owner_email: Mapped[str] = mapped_column(String(160), nullable=False)
    criticality_tier: Mapped[int] = mapped_column(Integer, default=3, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    nodes: Mapped[list["NetworkNode"]] = relationship(back_populates="department")


class NetworkZone(Base):
    __tablename__ = "network_zones"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    security_level: Mapped[int] = mapped_column(Integer, default=3, nullable=False)
    cidr_block: Mapped[str] = mapped_column(String(32), nullable=False)
    isolation_policy: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)

    subnets: Mapped[list["NetworkSubnet"]] = relationship(back_populates="zone", cascade="all, delete-orphan")
    nodes: Mapped[list["NetworkNode"]] = relationship(back_populates="network_zone")


class NetworkSubnet(Base):
    __tablename__ = "network_subnets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    zone_id: Mapped[int] = mapped_column(ForeignKey("network_zones.id", ondelete="CASCADE"), nullable=False, index=True)
    cidr: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    vlan_id: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    gateway_ip: Mapped[str] = mapped_column(String(45), nullable=False)
    gateway_node_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("network_nodes.id", ondelete="SET NULL", use_alter=True, name="fk_subnet_gateway_node"),
        nullable=True,
    )

    zone: Mapped["NetworkZone"] = relationship(back_populates="subnets")
    nodes: Mapped[list["NetworkNode"]] = relationship(
        "NetworkNode", foreign_keys="NetworkNode.subnet_id", back_populates="subnet"
    )


class TopologySnapshot(Base):
    __tablename__ = "topology_snapshots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    version: Mapped[str] = mapped_column(String(32), nullable=False)
    seed: Mapped[int] = mapped_column(Integer, nullable=False)
    node_count: Mapped[int] = mapped_column(Integer, nullable=False)
    connection_count: Mapped[int] = mapped_column(Integer, nullable=False)
    parameters: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class SegmentationPolicy(Base):
    __tablename__ = "segmentation_policies"
    __table_args__ = (
        UniqueConstraint("source_zone_id", "target_zone_id", "priority", name="uq_policy_zone_pair_priority"),
        CheckConstraint("action IN ('allow', 'restrict', 'deny')", name="ck_policy_action"),
        CheckConstraint(
            "min_trust_level IN ('untrusted', 'dmz', 'internal', 'privileged')",
            name="ck_policy_trust_level",
        ),
        Index("ix_policy_zone_lookup", "source_zone_id", "target_zone_id", "enabled", "priority"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    rule_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    source_zone_id: Mapped[int] = mapped_column(
        ForeignKey("network_zones.id", ondelete="CASCADE"), nullable=False, index=True
    )
    target_zone_id: Mapped[int] = mapped_column(
        ForeignKey("network_zones.id", ondelete="CASCADE"), nullable=False, index=True
    )
    action: Mapped[str] = mapped_column(String(24), nullable=False)
    allowed_protocols: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    allowed_ports: Mapped[list[int]] = mapped_column(JSON, default=list, nullable=False)
    min_trust_level: Mapped[str] = mapped_column(String(24), default="internal", nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    source_zone: Mapped["NetworkZone"] = relationship("NetworkZone", foreign_keys=[source_zone_id])
    target_zone: Mapped["NetworkZone"] = relationship("NetworkZone", foreign_keys=[target_zone_id])
    connections: Mapped[list["NetworkConnection"]] = relationship(back_populates="policy_rule")


class NetworkNode(Base):
    __tablename__ = "network_nodes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    node_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(24), default="healthy", nullable=False, index=True)
    zone: Mapped[str] = mapped_column(String(64), default="core", nullable=False)
    criticality: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    exposure: Mapped[float] = mapped_column(Float, default=0.25, nullable=False)
    synthetic_ip: Mapped[str] = mapped_column(String(45), nullable=False)
    risk_score: Mapped[float] = mapped_column(Float, default=5.0, nullable=False)
    tier: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    asset_uid: Mapped[Optional[str]] = mapped_column(String(48), unique=True, nullable=True, index=True)
    hostname: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    mac_address: Mapped[Optional[str]] = mapped_column(String(17), nullable=True)
    os_name: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    service_roles: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    lifecycle_status: Mapped[str] = mapped_column(String(24), default="active", nullable=False)
    owner: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    department_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("departments.id", ondelete="SET NULL"), nullable=True, index=True
    )
    zone_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("network_zones.id", ondelete="SET NULL"), nullable=True, index=True
    )
    subnet_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("network_subnets.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    department: Mapped[Optional["Department"]] = relationship("Department", back_populates="nodes")
    network_zone: Mapped[Optional["NetworkZone"]] = relationship("NetworkZone", back_populates="nodes")
    subnet: Mapped[Optional["NetworkSubnet"]] = relationship(
        "NetworkSubnet", foreign_keys=[subnet_id], back_populates="nodes"
    )

    outgoing: Mapped[list["NetworkConnection"]] = relationship(
        "NetworkConnection", foreign_keys="NetworkConnection.source_id", back_populates="source", cascade="all, delete-orphan"
    )
    incoming: Mapped[list["NetworkConnection"]] = relationship(
        "NetworkConnection", foreign_keys="NetworkConnection.target_id", back_populates="target", cascade="all, delete-orphan"
    )
    telemetry: Mapped[list["TelemetryEvent"]] = relationship(
        "TelemetryEvent",
        foreign_keys="TelemetryEvent.source_node_id",
        back_populates="source_node",
    )
    detections: Mapped[list["ThreatDetection"]] = relationship(back_populates="node")
    incidents: Mapped[list["SecurityIncident"]] = relationship(back_populates="node")

    @property
    def connections(self) -> list["NetworkConnection"]:
        return list(self.outgoing) + list(self.incoming)


class NetworkConnection(Base):
    __tablename__ = "network_connections"
    __table_args__ = (
        UniqueConstraint("source_id", "target_id", name="uq_connection_pair"),
        CheckConstraint(
            "policy_status IN ('permitted', 'restricted', 'prohibited', 'unclassified')",
            name="ck_connection_policy_status",
        ),
        CheckConstraint(
            "enforcement_state IN ('unblocked', 'restricted', 'blocked')",
            name="ck_connection_enforcement_state",
        ),
        Index("ix_connections_active", "active"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("network_nodes.id", ondelete="CASCADE"), nullable=False)
    target_id: Mapped[int] = mapped_column(ForeignKey("network_nodes.id", ondelete="CASCADE"), nullable=False)
    link_type: Mapped[str] = mapped_column(String(32), default="data", nullable=False)
    bandwidth_mbps: Mapped[int] = mapped_column(Integer, default=1000, nullable=False)
    latency_ms: Mapped[float] = mapped_column(Float, default=2.5, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    allowed_protocols: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    allowed_ports: Mapped[list[int]] = mapped_column(JSON, default=list, nullable=False)
    direction: Mapped[str] = mapped_column(String(24), default="bidirectional", nullable=False)
    purpose: Mapped[str] = mapped_column(String(64), default="service_traffic", nullable=False)
    trust_level: Mapped[str] = mapped_column(String(24), default="internal", nullable=False)
    policy_status: Mapped[str] = mapped_column(String(24), default="unclassified", nullable=False, index=True)
    policy_rule_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("segmentation_policies.id", ondelete="SET NULL"), nullable=True, index=True
    )
    violation_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_legacy: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    evaluated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    enforcement_state: Mapped[str] = mapped_column(String(24), default="unblocked", nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    source: Mapped["NetworkNode"] = relationship("NetworkNode", foreign_keys=[source_id], back_populates="outgoing")
    target: Mapped["NetworkNode"] = relationship("NetworkNode", foreign_keys=[target_id], back_populates="incoming")
    policy_rule: Mapped[Optional["SegmentationPolicy"]] = relationship(
        "SegmentationPolicy", back_populates="connections"
    )


class TelemetryEvent(Base):
    __tablename__ = "telemetry_events"
    __table_args__ = (
        Index("ix_telemetry_timestamp", "timestamp"),
        Index("ix_telemetry_source", "source_node_id", "timestamp"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    event_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    source_node_id: Mapped[int] = mapped_column(ForeignKey("network_nodes.id", ondelete="CASCADE"), nullable=False)
    destination_node_id: Mapped[Optional[int]] = mapped_column(ForeignKey("network_nodes.id", ondelete="SET NULL"))

    traffic_bytes: Mapped[float] = mapped_column(Float, nullable=False)
    connection_frequency: Mapped[float] = mapped_column(Float, nullable=False)
    failed_connections: Mapped[float] = mapped_column(Float, nullable=False)
    auth_failures: Mapped[float] = mapped_column(Float, nullable=False)
    cpu_utilization: Mapped[float] = mapped_column(Float, nullable=False)
    memory_utilization: Mapped[float] = mapped_column(Float, nullable=False)
    packet_loss_pct: Mapped[float] = mapped_column(Float, nullable=False)
    bytes_out_ratio: Mapped[float] = mapped_column(Float, nullable=False)
    duration_ms: Mapped[float] = mapped_column(Float, default=120.0, nullable=False)

    protocol: Mapped[str] = mapped_column(String(24), default="HTTPS", nullable=False)
    destination_port: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    scenario_tag: Mapped[str] = mapped_column(String(64), default="normal", nullable=False)
    synthetic_label: Mapped[str] = mapped_column(String(32), default="normal", nullable=False)

    # Phase 3 internal ground-truth and provenance metadata (never passed to ML FEATURE_NAMES)
    campaign_uid: Mapped[Optional[str]] = mapped_column(String(48), nullable=True, index=True)
    campaign_stage: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    ground_truth_category: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    is_policy_violation: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    dataset_uid: Mapped[Optional[str]] = mapped_column(
        String(48), ForeignKey("telemetry_datasets.dataset_uid", ondelete="SET NULL"), nullable=True, index=True
    )

    source_node: Mapped["NetworkNode"] = relationship("NetworkNode", foreign_keys=[source_node_id], back_populates="telemetry")
    detections: Mapped[list["ThreatDetection"]] = relationship(back_populates="telemetry_event")
    dataset: Mapped[Optional["TelemetryDataset"]] = relationship(back_populates="events")


class TelemetryDataset(Base):
    __tablename__ = "telemetry_datasets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    dataset_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), default="synthetic-dataset", nullable=False)
    generator_version: Mapped[str] = mapped_column(String(32), default="3.0.0", nullable=False)
    schema_version: Mapped[str] = mapped_column(String(32), default="3.1.0", nullable=False)
    seed: Mapped[int] = mapped_column(Integer, default=42, nullable=False)
    config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    event_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    label_distribution: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    events: Mapped[list["TelemetryEvent"]] = relationship(back_populates="dataset")


class ThreatDetection(Base):
    __tablename__ = "threat_detections"
    __table_args__ = (
        Index("ix_detections_detected_at", "detected_at"),
        Index("ix_detections_severity", "severity"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    detection_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    telemetry_event_id: Mapped[int] = mapped_column(
        ForeignKey("telemetry_events.id", ondelete="CASCADE"), nullable=False, index=True
    )
    node_id: Mapped[int] = mapped_column(ForeignKey("network_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    model_name: Mapped[str] = mapped_column(String(64), nullable=False)
    model_version: Mapped[str] = mapped_column(String(32), nullable=False)
    anomaly_score: Mapped[float] = mapped_column(Float, nullable=False)
    threshold: Mapped[float] = mapped_column(Float, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    confidence_definition: Mapped[str] = mapped_column(Text, nullable=False)
    is_anomaly: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    threat_category: Mapped[str] = mapped_column(String(64), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    explanation: Mapped[Text] = mapped_column(Text, nullable=False)
    classification_reason: Mapped[Text] = mapped_column(Text, nullable=False)
    feature_contributions: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    alert_status: Mapped[str] = mapped_column(String(32), default="open", server_default="open", nullable=False)
    triage_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    telemetry_event: Mapped["TelemetryEvent"] = relationship("TelemetryEvent", back_populates="detections")
    node: Mapped["NetworkNode"] = relationship("NetworkNode", back_populates="detections")
    incidents: Mapped[list["SecurityIncident"]] = relationship(back_populates="detection")


class SimulationSession(Base):
    __tablename__ = "simulation_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    session_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), default="SOC Demonstration", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="idle", nullable=False, index=True)
    scenario: Mapped[str] = mapped_column(String(64), default="credential_storm", nullable=False)
    target_node_code: Mapped[Optional[str]] = mapped_column(String(32))
    seed: Mapped[int] = mapped_column(Integer, default=42, nullable=False)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    paused_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    events_processed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    detections_created: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    incidents_created: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    incidents: Mapped[list["SecurityIncident"]] = relationship(back_populates="session")


class SecurityIncident(Base):
    __tablename__ = "security_incidents"
    __table_args__ = (
        Index("ix_incidents_status_severity", "status", "severity"),
        Index("ix_incidents_created_at", "created_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    incident_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    node_id: Mapped[int] = mapped_column(ForeignKey("network_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    detection_id: Mapped[int] = mapped_column(ForeignKey("threat_detections.id", ondelete="CASCADE"), nullable=False, index=True)
    simulation_session_id: Mapped[Optional[int]] = mapped_column(ForeignKey("simulation_sessions.id", ondelete="SET NULL"))
    severity: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(24), default="open", nullable=False, index=True)
    risk_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    analyst_decision: Mapped[Optional[str]] = mapped_column(String(64))
    timeline: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    node: Mapped["NetworkNode"] = relationship("NetworkNode", back_populates="incidents")
    detection: Mapped["ThreatDetection"] = relationship("ThreatDetection", back_populates="incidents")
    session: Mapped[Optional["SimulationSession"]] = relationship("SimulationSession", back_populates="incidents")
    assessments: Mapped[list["RiskAssessment"]] = relationship(back_populates="incident", cascade="all, delete-orphan")
    recommendations: Mapped[list["AIRecommendation"]] = relationship(
        back_populates="incident", cascade="all, delete-orphan"
    )
    actions: Mapped[list["ResponseAction"]] = relationship(back_populates="incident", cascade="all, delete-orphan")


class RiskAssessment(Base):
    __tablename__ = "risk_assessments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    incident_id: Mapped[int] = mapped_column(ForeignKey("security_incidents.id", ondelete="CASCADE"), nullable=False, index=True)
    node_id: Mapped[int] = mapped_column(ForeignKey("network_nodes.id", ondelete="CASCADE"), nullable=False)
    risk_score: Mapped[float] = mapped_column(Float, nullable=False)
    risk_category: Mapped[str] = mapped_column(String(24), nullable=False)
    explanation: Mapped[Text] = mapped_column(Text, nullable=False)
    evidence: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    assessed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    incident: Mapped["SecurityIncident"] = relationship("SecurityIncident", back_populates="assessments")


class AIRecommendation(Base):
    __tablename__ = "ai_recommendations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    incident_id: Mapped[int] = mapped_column(ForeignKey("security_incidents.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    action_type: Mapped[str] = mapped_column(String(48), nullable=False)
    rationale: Mapped[Text] = mapped_column(Text, nullable=False)
    expected_impact: Mapped[Text] = mapped_column(Text, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, default=0.7, nullable=False)
    approval_status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    incident: Mapped["SecurityIncident"] = relationship("SecurityIncident", back_populates="recommendations")
    actions: Mapped[list["ResponseAction"]] = relationship(back_populates="recommendation")


class ResponseAction(Base):
    __tablename__ = "response_actions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    incident_id: Mapped[int] = mapped_column(ForeignKey("security_incidents.id", ondelete="CASCADE"), nullable=False, index=True)
    recommendation_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ai_recommendations.id", ondelete="SET NULL"))
    action_type: Mapped[str] = mapped_column(String(48), nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False, index=True)
    actor: Mapped[str] = mapped_column(String(64), default="analyst", nullable=False)
    approval_note: Mapped[Optional[str]] = mapped_column(String(500))
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    executed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)

    incident: Mapped["SecurityIncident"] = relationship("SecurityIncident", back_populates="actions")
    recommendation: Mapped[Optional["AIRecommendation"]] = relationship("AIRecommendation", back_populates="actions")


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_timestamp", "timestamp"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    actor: Mapped[str] = mapped_column(String(64), default="system", nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    target_type: Mapped[str] = mapped_column(String(48), nullable=False)
    target_id: Mapped[Optional[str]] = mapped_column(String(64))
    outcome: Mapped[str] = mapped_column(String(24), default="success", nullable=False)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    user: Mapped[Optional["User"]] = relationship("User", back_populates="audit_logs")


class DetectionRule(Base):
    __tablename__ = "detection_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    rule_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(String(64), default="anomaly", nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="HIGH", nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    threshold: Mapped[float] = mapped_column(Float, default=0.7, nullable=False)
    metric: Mapped[str] = mapped_column(String(64), default="anomaly_score", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class SoarPlaybook(Base):
    __tablename__ = "soar_playbooks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    playbook_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    trigger_category: Mapped[str] = mapped_column(String(64), default="anomaly", nullable=False)
    severity_threshold: Mapped[str] = mapped_column(String(16), default="HIGH", nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    steps_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    simulated_only: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class SoarPlaybookRun(Base):
    __tablename__ = "soar_playbook_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    run_uid: Mapped[str] = mapped_column(String(48), unique=True, nullable=False, index=True)
    playbook_uid: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    playbook_name: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="executed", nullable=False, index=True)
    actor: Mapped[str] = mapped_column(String(64), nullable=False)
    target_ref: Mapped[str] = mapped_column(String(120), default="sandbox", nullable=False)
    incident_uid: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    steps_executed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    simulated: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    executed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    rolled_back_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class CustomSimulationScenario(Base):
    __tablename__ = "custom_simulation_scenarios"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    key: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    expected_category: Mapped[str] = mapped_column(String(64), default="anomaly", nullable=False)
    default_target: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class PlatformRecentEvent(Base):
    __tablename__ = "platform_recent_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    event_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    channel: Mapped[str] = mapped_column(String(64), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
