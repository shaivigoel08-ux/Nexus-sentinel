"""phase 2b.1 segmentation policy data model

Revision ID: e5f8b23d4c14
Revises: d4e7a91c2b03
Create Date: 2026-12-26 16:36:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "e5f8b23d4c14"
down_revision: Union[str, None] = "d4e7a91c2b03"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "segmentation_policies",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("rule_uid", sa.String(length=48), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("source_zone_id", sa.Integer(), nullable=False),
        sa.Column("target_zone_id", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(length=24), nullable=False),
        sa.Column("allowed_protocols", sa.JSON(), server_default="[]", nullable=False),
        sa.Column("allowed_ports", sa.JSON(), server_default="[]", nullable=False),
        sa.Column("min_trust_level", sa.String(length=24), server_default="internal", nullable=False),
        sa.Column("priority", sa.Integer(), server_default="100", nullable=False),
        sa.Column("enabled", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("action IN ('allow', 'restrict', 'deny')", name="ck_policy_action"),
        sa.CheckConstraint(
            "min_trust_level IN ('untrusted', 'dmz', 'internal', 'privileged')",
            name="ck_policy_trust_level",
        ),
        sa.ForeignKeyConstraint(["source_zone_id"], ["network_zones.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["target_zone_id"], ["network_zones.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("source_zone_id", "target_zone_id", "priority", name="uq_policy_zone_pair_priority"),
    )
    op.create_index(op.f("ix_segmentation_policies_enabled"), "segmentation_policies", ["enabled"], unique=False)
    op.create_index(op.f("ix_segmentation_policies_id"), "segmentation_policies", ["id"], unique=False)
    op.create_index(op.f("ix_segmentation_policies_rule_uid"), "segmentation_policies", ["rule_uid"], unique=True)
    op.create_index(
        op.f("ix_segmentation_policies_source_zone_id"), "segmentation_policies", ["source_zone_id"], unique=False
    )
    op.create_index(
        op.f("ix_segmentation_policies_target_zone_id"), "segmentation_policies", ["target_zone_id"], unique=False
    )
    op.create_index(
        "ix_policy_zone_lookup",
        "segmentation_policies",
        ["source_zone_id", "target_zone_id", "enabled", "priority"],
        unique=False,
    )

    with op.batch_alter_table("network_connections") as batch_op:
        batch_op.add_column(
            sa.Column("policy_status", sa.String(length=24), server_default="unclassified", nullable=False)
        )
        batch_op.add_column(sa.Column("policy_rule_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("violation_reason", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("is_legacy", sa.Boolean(), server_default=sa.false(), nullable=False))
        batch_op.add_column(sa.Column("evaluated_at", sa.DateTime(timezone=True), nullable=True))
        batch_op.add_column(
            sa.Column("enforcement_state", sa.String(length=24), server_default="unblocked", nullable=False)
        )
        batch_op.create_check_constraint(
            "ck_connection_policy_status",
            "policy_status IN ('permitted', 'restricted', 'prohibited', 'unclassified')",
        )
        batch_op.create_check_constraint(
            "ck_connection_enforcement_state",
            "enforcement_state IN ('unblocked', 'restricted', 'blocked')",
        )
        batch_op.create_foreign_key(
            "fk_connection_policy_rule",
            "segmentation_policies",
            ["policy_rule_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_index(op.f("ix_network_connections_policy_status"), ["policy_status"], unique=False)
        batch_op.create_index(op.f("ix_network_connections_policy_rule_id"), ["policy_rule_id"], unique=False)
        batch_op.create_index(op.f("ix_network_connections_enforcement_state"), ["enforcement_state"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("network_connections") as batch_op:
        batch_op.drop_index(op.f("ix_network_connections_enforcement_state"))
        batch_op.drop_index(op.f("ix_network_connections_policy_rule_id"))
        batch_op.drop_index(op.f("ix_network_connections_policy_status"))
        batch_op.drop_constraint("fk_connection_policy_rule", type_="foreignkey")
        batch_op.drop_constraint("ck_connection_enforcement_state", type_="check")
        batch_op.drop_constraint("ck_connection_policy_status", type_="check")
        batch_op.drop_column("enforcement_state")
        batch_op.drop_column("evaluated_at")
        batch_op.drop_column("is_legacy")
        batch_op.drop_column("violation_reason")
        batch_op.drop_column("policy_rule_id")
        batch_op.drop_column("policy_status")

    op.drop_index("ix_policy_zone_lookup", table_name="segmentation_policies")
    op.drop_index(op.f("ix_segmentation_policies_target_zone_id"), table_name="segmentation_policies")
    op.drop_index(op.f("ix_segmentation_policies_source_zone_id"), table_name="segmentation_policies")
    op.drop_index(op.f("ix_segmentation_policies_rule_uid"), table_name="segmentation_policies")
    op.drop_index(op.f("ix_segmentation_policies_id"), table_name="segmentation_policies")
    op.drop_index(op.f("ix_segmentation_policies_enabled"), table_name="segmentation_policies")
    op.drop_table("segmentation_policies")
