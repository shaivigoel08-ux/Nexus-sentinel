"""Phase 8 integration persistence model for idempotent campaign-to-Phase-5 processing."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import DateTime, Float, ForeignKey, Index, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base

PHASE8_PROCESSING_STATUSES = (
    "PENDING",
    "PROCESSING",
    "COMPLETED",
    "FAILED",
    "RETRYABLE_FAILURE",
    "DUPLICATE",
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Phase8IntegrationRecord(Base):
    """Persistent idempotency and provenance record for telemetry -> Phase 5 integration."""

    __tablename__ = "p8_integration_records"
    __table_args__ = (
        Index("ix_p8_integration_campaign_status", "campaign_uid", "status"),
        Index("ix_p8_integration_event_id", "telemetry_event_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    processing_uid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    processing_scope: Mapped[str] = mapped_column(String(64), default="default", nullable=False)

    telemetry_event_id: Mapped[int] = mapped_column(
        ForeignKey("telemetry_events.id", ondelete="CASCADE"), nullable=False
    )
    event_uid: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    campaign_uid: Mapped[Optional[str]] = mapped_column(String(48), nullable=True, index=True)

    status: Mapped[str] = mapped_column(String(32), default="PENDING", nullable=False, index=True)
    attempt_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    duration_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)

    error_category: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    ml_anomaly_score: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    ml_risk_band: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    ml_is_anomaly: Mapped[Optional[bool]] = mapped_column(nullable=True)

    correlation_uids_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    incident_uids_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    assessment_uids_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    provenance_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
