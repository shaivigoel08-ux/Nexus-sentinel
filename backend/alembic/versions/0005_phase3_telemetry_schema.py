"""phase 3.1 telemetry schema and dataset metadata

Revision ID: f7a9c31e5d20
Revises: e5f8b23d4c14
Create Date: 2026-12-26 17:20:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f7a9c31e5d20"
down_revision: Union[str, None] = "e5f8b23d4c14"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "telemetry_datasets",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("dataset_uid", sa.String(length=48), nullable=False),
        sa.Column("name", sa.String(length=120), server_default="synthetic-dataset", nullable=False),
        sa.Column("generator_version", sa.String(length=32), server_default="3.0.0", nullable=False),
        sa.Column("schema_version", sa.String(length=32), server_default="3.1.0", nullable=False),
        sa.Column("seed", sa.Integer(), server_default="42", nullable=False),
        sa.Column("config", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("event_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("label_distribution", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_telemetry_datasets_dataset_uid"), "telemetry_datasets", ["dataset_uid"], unique=True)
    op.create_index(op.f("ix_telemetry_datasets_id"), "telemetry_datasets", ["id"], unique=False)

    with op.batch_alter_table("telemetry_events") as batch_op:
        batch_op.add_column(sa.Column("destination_port", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("campaign_uid", sa.String(length=48), nullable=True))
        batch_op.add_column(sa.Column("campaign_stage", sa.String(length=32), nullable=True))
        batch_op.add_column(sa.Column("ground_truth_category", sa.String(length=64), nullable=True))
        batch_op.add_column(
            sa.Column("is_policy_violation", sa.Boolean(), server_default=sa.false(), nullable=False)
        )
        batch_op.add_column(sa.Column("dataset_uid", sa.String(length=48), nullable=True))
        batch_op.create_foreign_key(
            "fk_telemetry_events_dataset_uid",
            "telemetry_datasets",
            ["dataset_uid"],
            ["dataset_uid"],
            ondelete="SET NULL",
        )
        batch_op.create_index(op.f("ix_telemetry_events_campaign_uid"), ["campaign_uid"], unique=False)
        batch_op.create_index(op.f("ix_telemetry_events_dataset_uid"), ["dataset_uid"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("telemetry_events") as batch_op:
        batch_op.drop_index(op.f("ix_telemetry_events_dataset_uid"))
        batch_op.drop_index(op.f("ix_telemetry_events_campaign_uid"))
        batch_op.drop_constraint("fk_telemetry_events_dataset_uid", type_="foreignkey")
        batch_op.drop_column("dataset_uid")
        batch_op.drop_column("is_policy_violation")
        batch_op.drop_column("ground_truth_category")
        batch_op.drop_column("campaign_stage")
        batch_op.drop_column("campaign_uid")
        batch_op.drop_column("destination_port")

    op.drop_index(op.f("ix_telemetry_datasets_id"), table_name="telemetry_datasets")
    op.drop_index(op.f("ix_telemetry_datasets_dataset_uid"), table_name="telemetry_datasets")
    op.drop_table("telemetry_datasets")
