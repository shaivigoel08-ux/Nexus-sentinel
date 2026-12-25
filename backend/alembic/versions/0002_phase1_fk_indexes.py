"""add phase 1 foreign key indexes

Revision ID: c8a12f4e9102
Revises: b5938ea9f84f
Create Date: 2026-12-25 22:30:00.000000
"""

from typing import Sequence, Union

from alembic import op


revision: str = "c8a12f4e9102"
down_revision: Union[str, None] = "b5938ea9f84f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index(op.f("ix_threat_detections_node_id"), "threat_detections", ["node_id"], unique=False)
    op.create_index(
        op.f("ix_threat_detections_telemetry_event_id"),
        "threat_detections",
        ["telemetry_event_id"],
        unique=False,
    )
    op.create_index(op.f("ix_security_incidents_node_id"), "security_incidents", ["node_id"], unique=False)
    op.create_index(op.f("ix_security_incidents_detection_id"), "security_incidents", ["detection_id"], unique=False)
    op.create_index(op.f("ix_risk_assessments_incident_id"), "risk_assessments", ["incident_id"], unique=False)
    op.create_index(op.f("ix_ai_recommendations_incident_id"), "ai_recommendations", ["incident_id"], unique=False)
    op.create_index(op.f("ix_response_actions_incident_id"), "response_actions", ["incident_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_response_actions_incident_id"), table_name="response_actions")
    op.drop_index(op.f("ix_ai_recommendations_incident_id"), table_name="ai_recommendations")
    op.drop_index(op.f("ix_risk_assessments_incident_id"), table_name="risk_assessments")
    op.drop_index(op.f("ix_security_incidents_detection_id"), table_name="security_incidents")
    op.drop_index(op.f("ix_security_incidents_node_id"), table_name="security_incidents")
    op.drop_index(op.f("ix_threat_detections_telemetry_event_id"), table_name="threat_detections")
    op.drop_index(op.f("ix_threat_detections_node_id"), table_name="threat_detections")
