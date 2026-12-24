"""Deterministic, explainable risk scoring engine."""

from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.sentinel import NetworkConnection, NetworkNode, SecurityIncident, ThreatDetection, utcnow

SEVERITY_WEIGHTS = {"LOW": 5.0, "MEDIUM": 12.0, "HIGH": 20.0, "CRITICAL": 28.0}


def _degree(db: Session, node_id: int) -> int:
    incoming = db.scalar(
        select(func.count(NetworkConnection.id)).where(NetworkConnection.target_id == node_id)
    ) or 0
    outgoing = db.scalar(
        select(func.count(NetworkConnection.id)).where(NetworkConnection.source_id == node_id)
    ) or 0
    return int(incoming + outgoing)


def _neighbor_ids(db: Session, node_id: int) -> set[int]:
    src = db.scalars(select(NetworkConnection.target_id).where(NetworkConnection.source_id == node_id)).all()
    dst = db.scalars(select(NetworkConnection.source_id).where(NetworkConnection.target_id == node_id)).all()
    return set(src) | set(dst)


def compute_risk_assessment(
    db: Session,
    node: NetworkNode,
    detection: ThreatDetection,
) -> dict[str, Any]:
    """Compute a transparent 0-100 risk score from stored records only."""
    degree = _degree(db, node.id)
    neighbors = _neighbor_ids(db, node.id)
    related = 0
    if neighbors:
        related = db.scalar(
            select(func.count(SecurityIncident.id)).where(
                SecurityIncident.node_id.in_(neighbors),
                SecurityIncident.status.in_(("open", "investigating")),
            )
        ) or 0

    anomaly_component = round(detection.anomaly_score * 40.0, 2)
    severity_component = SEVERITY_WEIGHTS.get(detection.severity, 5.0)
    criticality_component = round(float(node.criticality) * 3.0, 2)
    exposure_component = round(float(node.exposure) * 10.0, 2)
    topology_component = round(min(degree, 10) * 1.0, 2)
    context_component = round(min(int(related), 5) * 2.0, 2)

    score = round(
        min(
            100.0,
            anomaly_component
            + severity_component
            + criticality_component
            + exposure_component
            + topology_component
            + context_component,
        ),
        2,
    )

    if score >= 80:
        category = "critical"
    elif score >= 60:
        category = "high"
    elif score >= 35:
        category = "medium"
    else:
        category = "low"

    evidence = [
        {
            "source": "ml_detection",
            "fact": f"Isolation Forest deviation index {detection.anomaly_score:.3f} (threshold {detection.threshold:.3f})",
            "contribution": anomaly_component,
        },
        {
            "source": "classification",
            "fact": f"{detection.threat_category} classified as {detection.severity}",
            "contribution": severity_component,
        },
        {
            "source": "node_inventory",
            "fact": f"Node {node.code} ({node.node_type}) has criticality {node.criticality}/5 and exposure {node.exposure:.2f}",
            "contribution": round(criticality_component + exposure_component, 2),
        },
        {
            "source": "topology",
            "fact": f"{degree} direct connections; {related} adjacent node(s) with open incidents",
            "contribution": round(topology_component + context_component, 2),
        },
    ]

    explanation = (
        f"Risk score {score:.1f}/100 ({category}) for {node.code} combines the ML anomaly deviation "
        f"({anomaly_component:.1f}), {detection.severity.lower()} severity weight ({severity_component:.1f}), "
        f"node criticality/exposure ({criticality_component + exposure_component:.1f}), and topology "
        f"context ({topology_component + context_component:.1f}). This is a deterministic simulation "
        f"score derived from stored synthetic telemetry, not a confirmed compromise rating."
    )

    return {
        "risk_score": score,
        "risk_category": category,
        "explanation": explanation,
        "evidence": evidence,
        "assessed_at": utcnow(),
    }
