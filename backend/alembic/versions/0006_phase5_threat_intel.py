"""Phase 5 Threat Intelligence, Incidents, Response & Audit schema."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "a3c9e12b4f10"
down_revision = "f7a9c31e5d20"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ti_sources",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("source_uid", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("provider_type", sa.String(length=32), nullable=False),
        sa.Column("reliability_score", sa.Float(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
        sa.UniqueConstraint("source_uid"),
    )
    op.create_index("ix_ti_sources_source_uid", "ti_sources", ["source_uid"])

    op.create_table(
        "ti_indicators",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("indicator_uid", sa.String(length=64), nullable=False),
        sa.Column("source_id", sa.Integer(), nullable=False),
        sa.Column("ioc_type", sa.String(length=16), nullable=False),
        sa.Column("raw_value", sa.String(length=1024), nullable=False),
        sa.Column("normalized_value", sa.String(length=1024), nullable=False),
        sa.Column("dedupe_key", sa.String(length=1056), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=False),
        sa.Column("severity", sa.String(length=16), nullable=False),
        sa.Column("tags_json", sa.JSON(), nullable=False),
        sa.Column("provenance_json", sa.JSON(), nullable=False),
        sa.Column("first_seen", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["source_id"], ["ti_sources.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("dedupe_key"),
        sa.UniqueConstraint("indicator_uid"),
    )
    op.create_index("ix_ti_indicators_indicator_uid", "ti_indicators", ["indicator_uid"])
    op.create_index("ix_ti_indicators_source_id", "ti_indicators", ["source_id"])
    op.create_index("ix_ti_indicators_ioc_type", "ti_indicators", ["ioc_type"])
    op.create_index("ix_ti_indicators_normalized_value", "ti_indicators", ["normalized_value"])
    op.create_index("ix_ti_indicators_status", "ti_indicators", ["status"])
    op.create_index("ix_ti_indicators_severity", "ti_indicators", ["severity"])
    op.create_index("ix_ti_indicators_type_norm", "ti_indicators", ["ioc_type", "normalized_value"])
    op.create_index("ix_ti_indicators_status_expires", "ti_indicators", ["status", "expires_at"])

    op.create_table(
        "ti_enrichments",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("enrichment_uid", sa.String(length=64), nullable=False),
        sa.Column("indicator_id", sa.Integer(), nullable=False),
        sa.Column("adapter_name", sa.String(length=64), nullable=False),
        sa.Column("is_simulated", sa.Boolean(), nullable=False),
        sa.Column("normalized_confidence", sa.Float(), nullable=False),
        sa.Column("freshness_status", sa.String(length=16), nullable=False),
        sa.Column("related_iocs_json", sa.JSON(), nullable=False),
        sa.Column("threat_actors_json", sa.JSON(), nullable=False),
        sa.Column("campaigns_json", sa.JSON(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("raw_context_json", sa.JSON(), nullable=False),
        sa.Column("enriched_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["indicator_id"], ["ti_indicators.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("enrichment_uid"),
    )
    op.create_index("ix_ti_enrichments_enrichment_uid", "ti_enrichments", ["enrichment_uid"])
    op.create_index("ix_ti_enrichments_indicator_id", "ti_enrichments", ["indicator_id"])
    op.create_index("ix_ti_enrichments_enriched_at", "ti_enrichments", ["enriched_at"])

    op.create_table(
        "ti_correlations",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("correlation_uid", sa.String(length=64), nullable=False),
        sa.Column("indicator_id", sa.Integer(), nullable=True),
        sa.Column("detection_id", sa.Integer(), nullable=True),
        sa.Column("telemetry_event_id", sa.Integer(), nullable=True),
        sa.Column("node_id", sa.Integer(), nullable=True),
        sa.Column("match_type", sa.String(length=32), nullable=False),
        sa.Column("matched_field", sa.String(length=64), nullable=True),
        sa.Column("matched_value", sa.String(length=1024), nullable=True),
        sa.Column("correlation_score", sa.Float(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("evidence_json", sa.JSON(), nullable=False),
        sa.Column("explanation", sa.Text(), nullable=False),
        sa.Column("dedupe_key", sa.String(length=256), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["detection_id"], ["threat_detections.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["indicator_id"], ["ti_indicators.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["node_id"], ["network_nodes.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["telemetry_event_id"], ["telemetry_events.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("correlation_uid"),
        sa.UniqueConstraint("dedupe_key"),
    )
    op.create_index("ix_ti_correlations_correlation_uid", "ti_correlations", ["correlation_uid"])
    op.create_index("ix_ti_correlations_indicator_id", "ti_correlations", ["indicator_id"])
    op.create_index("ix_ti_correlations_detection_id", "ti_correlations", ["detection_id"])
    op.create_index("ix_ti_correlations_telemetry_event_id", "ti_correlations", ["telemetry_event_id"])
    op.create_index("ix_ti_correlations_node_id", "ti_correlations", ["node_id"])
    op.create_index("ix_ti_correlations_match_type", "ti_correlations", ["match_type"])
    op.create_index("ix_ti_correlations_status", "ti_correlations", ["status"])
    op.create_index("ix_ti_correlations_created_at", "ti_correlations", ["created_at"])

    op.create_table(
        "p5_incidents",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("incident_uid", sa.String(length=64), nullable=False),
        sa.Column("dedupe_key", sa.String(length=256), nullable=True),
        sa.Column("title", sa.String(length=256), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("severity", sa.String(length=16), nullable=False),
        sa.Column("priority", sa.String(length=8), nullable=False),
        sa.Column("risk_score", sa.Float(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("assigned_to", sa.String(length=128), nullable=True),
        sa.Column("source_node_id", sa.Integer(), nullable=True),
        sa.Column("correlation_id", sa.Integer(), nullable=True),
        sa.Column("detection_id", sa.Integer(), nullable=True),
        sa.Column("related_incident_ids_json", sa.JSON(), nullable=False),
        sa.Column("evidence_json", sa.JSON(), nullable=False),
        sa.Column("notes_json", sa.JSON(), nullable=False),
        sa.Column("timeline_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("contained_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["correlation_id"], ["ti_correlations.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["detection_id"], ["threat_detections.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["source_node_id"], ["network_nodes.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("dedupe_key"),
        sa.UniqueConstraint("incident_uid"),
    )
    op.create_index("ix_p5_incidents_incident_uid", "p5_incidents", ["incident_uid"])
    op.create_index("ix_p5_incidents_severity", "p5_incidents", ["severity"])
    op.create_index("ix_p5_incidents_priority", "p5_incidents", ["priority"])
    op.create_index("ix_p5_incidents_status", "p5_incidents", ["status"])
    op.create_index("ix_p5_incidents_source_node_id", "p5_incidents", ["source_node_id"])
    op.create_index("ix_p5_incidents_correlation_id", "p5_incidents", ["correlation_id"])
    op.create_index("ix_p5_incidents_detection_id", "p5_incidents", ["detection_id"])
    op.create_index("ix_p5_incidents_created_at", "p5_incidents", ["created_at"])

    op.create_table(
        "p5_assessments",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("assessment_uid", sa.String(length=64), nullable=False),
        sa.Column("incident_id", sa.Integer(), nullable=False),
        sa.Column("risk_score", sa.Float(), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=False),
        sa.Column("priority", sa.String(length=8), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=False),
        sa.Column("missing_evidence_json", sa.JSON(), nullable=False),
        sa.Column("recommendations_json", sa.JSON(), nullable=False),
        sa.Column("alternative_recommendations_json", sa.JSON(), nullable=False),
        sa.Column("mitre_techniques_json", sa.JSON(), nullable=False),
        sa.Column("is_deterministic", sa.Boolean(), nullable=False),
        sa.Column("llm_used", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["incident_id"], ["p5_incidents.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("assessment_uid"),
    )
    op.create_index("ix_p5_assessments_assessment_uid", "p5_assessments", ["assessment_uid"])
    op.create_index("ix_p5_assessments_incident_id", "p5_assessments", ["incident_id"])

    op.create_table(
        "p5_response_executions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("execution_uid", sa.String(length=64), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("incident_id", sa.Integer(), nullable=False),
        sa.Column("action_type", sa.String(length=48), nullable=False),
        sa.Column("risk_level", sa.String(length=16), nullable=False),
        sa.Column("target_ref", sa.String(length=256), nullable=False),
        sa.Column("parameters_json", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("simulated", sa.Boolean(), nullable=False),
        sa.Column("requested_by", sa.String(length=128), nullable=False),
        sa.Column("approved_by", sa.String(length=128), nullable=True),
        sa.Column("rejected_by", sa.String(length=128), nullable=True),
        sa.Column("rejection_reason", sa.Text(), nullable=True),
        sa.Column("before_state_json", sa.JSON(), nullable=False),
        sa.Column("after_state_json", sa.JSON(), nullable=False),
        sa.Column("outcome_message", sa.Text(), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("executed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("rolled_back_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["incident_id"], ["p5_incidents.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("execution_uid"),
        sa.UniqueConstraint("idempotency_key"),
    )
    op.create_index("ix_p5_response_executions_execution_uid", "p5_response_executions", ["execution_uid"])
    op.create_index("ix_p5_response_executions_incident_id", "p5_response_executions", ["incident_id"])
    op.create_index("ix_p5_response_executions_action_type", "p5_response_executions", ["action_type"])
    op.create_index("ix_p5_response_executions_status", "p5_response_executions", ["status"])

    op.create_table(
        "p5_audit_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("event_uid", sa.String(length=64), nullable=False),
        sa.Column("actor", sa.String(length=128), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("object_type", sa.String(length=64), nullable=False),
        sa.Column("object_id", sa.String(length=128), nullable=False),
        sa.Column("outcome", sa.String(length=32), nullable=False),
        sa.Column("details_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("event_uid"),
    )
    op.create_index("ix_p5_audit_events_event_uid", "p5_audit_events", ["event_uid"])
    op.create_index("ix_p5_audit_events_actor", "p5_audit_events", ["actor"])
    op.create_index("ix_p5_audit_events_action", "p5_audit_events", ["action"])
    op.create_index("ix_p5_audit_events_object_type", "p5_audit_events", ["object_type"])
    op.create_index("ix_p5_audit_events_object_id", "p5_audit_events", ["object_id"])
    op.create_index("ix_p5_audit_events_created_at", "p5_audit_events", ["created_at"])


def downgrade() -> None:
    op.drop_table("p5_audit_events")
    op.drop_table("p5_response_executions")
    op.drop_table("p5_assessments")
    op.drop_table("p5_incidents")
    op.drop_table("ti_correlations")
    op.drop_table("ti_enrichments")
    op.drop_table("ti_indicators")
    op.drop_table("ti_sources")
