"""Production readiness persistence: detection rules, alert_status, SOAR playbooks/runs, custom scenarios, platform events."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "c9e2a41f7b08"
down_revision = "b7d4f20a8c31"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("threat_detections") as batch_op:
        batch_op.add_column(
            sa.Column("alert_status", sa.String(length=32), nullable=False, server_default="open")
        )
        batch_op.add_column(sa.Column("triage_note", sa.Text(), nullable=True))

    op.create_table(
        "detection_rules",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("rule_uid", sa.String(length=48), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False),
        sa.Column("severity", sa.String(length=16), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("threshold", sa.Float(), nullable=False),
        sa.Column("metric", sa.String(length=64), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("rule_uid"),
    )
    op.create_index("ix_detection_rules_id", "detection_rules", ["id"])
    op.create_index("ix_detection_rules_rule_uid", "detection_rules", ["rule_uid"])

    op.create_table(
        "soar_playbooks",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("playbook_uid", sa.String(length=48), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("trigger_category", sa.String(length=64), nullable=False),
        sa.Column("severity_threshold", sa.String(length=16), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("requires_approval", sa.Boolean(), nullable=False),
        sa.Column("steps_json", sa.JSON(), nullable=False),
        sa.Column("simulated_only", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("playbook_uid"),
    )
    op.create_index("ix_soar_playbooks_id", "soar_playbooks", ["id"])
    op.create_index("ix_soar_playbooks_playbook_uid", "soar_playbooks", ["playbook_uid"])

    op.create_table(
        "soar_playbook_runs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("run_uid", sa.String(length=48), nullable=False),
        sa.Column("playbook_uid", sa.String(length=48), nullable=False),
        sa.Column("playbook_name", sa.String(length=120), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("actor", sa.String(length=64), nullable=False),
        sa.Column("target_ref", sa.String(length=120), nullable=False),
        sa.Column("incident_uid", sa.String(length=64), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("steps_executed", sa.Integer(), nullable=False),
        sa.Column("simulated", sa.Boolean(), nullable=False),
        sa.Column("executed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("rolled_back_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("run_uid"),
    )
    op.create_index("ix_soar_playbook_runs_id", "soar_playbook_runs", ["id"])
    op.create_index("ix_soar_playbook_runs_run_uid", "soar_playbook_runs", ["run_uid"])
    op.create_index("ix_soar_playbook_runs_playbook_uid", "soar_playbook_runs", ["playbook_uid"])
    op.create_index("ix_soar_playbook_runs_status", "soar_playbook_runs", ["status"])

    op.create_table(
        "custom_simulation_scenarios",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("expected_category", sa.String(length=64), nullable=False),
        sa.Column("default_target", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key"),
    )
    op.create_index("ix_custom_simulation_scenarios_id", "custom_simulation_scenarios", ["id"])
    op.create_index("ix_custom_simulation_scenarios_key", "custom_simulation_scenarios", ["key"])

    op.create_table(
        "platform_recent_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("event_uid", sa.String(length=64), nullable=False),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column("channel", sa.String(length=64), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=False),
        sa.Column("timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("event_uid"),
    )
    op.create_index("ix_platform_recent_events_id", "platform_recent_events", ["id"])
    op.create_index("ix_platform_recent_events_event_uid", "platform_recent_events", ["event_uid"])
    op.create_index("ix_platform_recent_events_event_type", "platform_recent_events", ["event_type"])
    op.create_index("ix_platform_recent_events_timestamp", "platform_recent_events", ["timestamp"])


def downgrade() -> None:
    op.drop_index("ix_platform_recent_events_timestamp", table_name="platform_recent_events")
    op.drop_index("ix_platform_recent_events_event_type", table_name="platform_recent_events")
    op.drop_index("ix_platform_recent_events_event_uid", table_name="platform_recent_events")
    op.drop_index("ix_platform_recent_events_id", table_name="platform_recent_events")
    op.drop_table("platform_recent_events")

    op.drop_index("ix_custom_simulation_scenarios_key", table_name="custom_simulation_scenarios")
    op.drop_index("ix_custom_simulation_scenarios_id", table_name="custom_simulation_scenarios")
    op.drop_table("custom_simulation_scenarios")

    op.drop_index("ix_soar_playbook_runs_status", table_name="soar_playbook_runs")
    op.drop_index("ix_soar_playbook_runs_playbook_uid", table_name="soar_playbook_runs")
    op.drop_index("ix_soar_playbook_runs_run_uid", table_name="soar_playbook_runs")
    op.drop_index("ix_soar_playbook_runs_id", table_name="soar_playbook_runs")
    op.drop_table("soar_playbook_runs")

    op.drop_index("ix_soar_playbooks_playbook_uid", table_name="soar_playbooks")
    op.drop_index("ix_soar_playbooks_id", table_name="soar_playbooks")
    op.drop_table("soar_playbooks")

    op.drop_index("ix_detection_rules_rule_uid", table_name="detection_rules")
    op.drop_index("ix_detection_rules_id", table_name="detection_rules")
    op.drop_table("detection_rules")

    with op.batch_alter_table("threat_detections") as batch_op:
        batch_op.drop_column("triage_note")
        batch_op.drop_column("alert_status")
