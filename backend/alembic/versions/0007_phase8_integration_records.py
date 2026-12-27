"""Phase 8 integration records table."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "b7d4f20a8c31"
down_revision = "a3c9e12b4f10"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "p8_integration_records",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("processing_uid", sa.String(length=64), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("processing_scope", sa.String(length=64), nullable=False),
        sa.Column("telemetry_event_id", sa.Integer(), nullable=False),
        sa.Column("event_uid", sa.String(length=48), nullable=False),
        sa.Column("campaign_uid", sa.String(length=48), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("attempt_count", sa.Integer(), nullable=False),
        sa.Column("duration_ms", sa.Float(), nullable=True),
        sa.Column("error_category", sa.String(length=64), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("ml_anomaly_score", sa.Float(), nullable=True),
        sa.Column("ml_risk_band", sa.String(length=32), nullable=True),
        sa.Column("ml_is_anomaly", sa.Boolean(), nullable=True),
        sa.Column("correlation_uids_json", sa.JSON(), nullable=False),
        sa.Column("incident_uids_json", sa.JSON(), nullable=False),
        sa.Column("assessment_uids_json", sa.JSON(), nullable=False),
        sa.Column("provenance_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["telemetry_event_id"], ["telemetry_events.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("idempotency_key"),
        sa.UniqueConstraint("processing_uid"),
    )
    op.create_index("ix_p8_integration_campaign_status", "p8_integration_records", ["campaign_uid", "status"])
    op.create_index("ix_p8_integration_event_id", "p8_integration_records", ["telemetry_event_id"])
    op.create_index("ix_p8_integration_records_campaign_uid", "p8_integration_records", ["campaign_uid"])
    op.create_index("ix_p8_integration_records_event_uid", "p8_integration_records", ["event_uid"])
    op.create_index("ix_p8_integration_records_idempotency_key", "p8_integration_records", ["idempotency_key"])
    op.create_index("ix_p8_integration_records_processing_uid", "p8_integration_records", ["processing_uid"])
    op.create_index("ix_p8_integration_records_status", "p8_integration_records", ["status"])


def downgrade() -> None:
    op.drop_index("ix_p8_integration_records_status", table_name="p8_integration_records")
    op.drop_index("ix_p8_integration_records_processing_uid", table_name="p8_integration_records")
    op.drop_index("ix_p8_integration_records_idempotency_key", table_name="p8_integration_records")
    op.drop_index("ix_p8_integration_records_event_uid", table_name="p8_integration_records")
    op.drop_index("ix_p8_integration_records_campaign_uid", table_name="p8_integration_records")
    op.drop_index("ix_p8_integration_event_id", table_name="p8_integration_records")
    op.drop_index("ix_p8_integration_campaign_status", table_name="p8_integration_records")
    op.drop_table("p8_integration_records")
