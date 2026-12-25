"""Deterministic threat classification layered on ML anomaly results."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping

from app.ml.detector import DetectionResult

THREAT_CATEGORIES = (
    "Anomalous network behavior",
    "Suspicious authentication activity",
    "Unusual data transfer",
    "Unexpected connection patterns",
    "Abnormal resource utilization",
)

_FEATURE_TO_CATEGORY = {
    "auth_failures": "Suspicious authentication activity",
    "failed_connections": "Suspicious authentication activity",
    "traffic_bytes": "Unusual data transfer",
    "bytes_out_ratio": "Unusual data transfer",
    "connection_frequency": "Unexpected connection patterns",
    "cpu_utilization": "Abnormal resource utilization",
    "memory_utilization": "Abnormal resource utilization",
    "packet_loss_pct": "Anomalous network behavior",
}

SEVERITY_ORDER = {"LOW": 0, "MEDIUM": 1, "HIGH": 2, "CRITICAL": 3}


@dataclass(frozen=True)
class ClassificationResult:
    threat_category: str
    severity: str
    classification_reason: str
    explanation: str


def classify_detection(
    result: DetectionResult,
    node_criticality: int = 2,
    scenario_tag: str = "normal",
) -> ClassificationResult:
    """Combine ML score, feature deviations and deterministic rules.

    An anomaly indicates deviation from the synthetic baseline; it does not by
    itself prove a security breach or compromise.
    """
    contributions = result.feature_contributions.get("all_features", [])
    by_feature = {item["feature"]: item for item in contributions}
    ranked = sorted(
        (item for item in contributions if item["z_score"] > 0),
        key=lambda item: item["z_score"],
        reverse=True,
    )

    if ranked:
        primary = ranked[0]
        category = _FEATURE_TO_CATEGORY.get(primary["feature"], "Anomalous network behavior")
    else:
        primary = None
        category = "Anomalous network behavior"

    critical_features = [item for item in ranked if item["z_score"] >= 3.0]
    deviation_score = sum(min(item["z_score"], 8.0) for item in ranked[:3])

    if not result.is_anomaly:
        severity = "LOW"
        reason = (
            f"Anomaly score {result.anomaly_score:.3f} is below the decision threshold "
            f"{result.threshold:.3f}; no anomalous classification applied."
        )
    else:
        effective = result.anomaly_score + 0.03 * (node_criticality - 2)
        if effective >= 0.88 or len(critical_features) >= 3:
            severity = "CRITICAL"
        elif effective >= 0.68 or len(critical_features) >= 2:
            severity = "HIGH"
        elif effective >= 0.40:
            severity = "MEDIUM"
        else:
            severity = "LOW"
        lead_label = primary["label"] if primary else "aggregate deviation"
        lead_z = float(primary.get("z_score", 0.0) or 0.0) if primary else 0.0
        reason = (
            f"ML deviation index {result.anomaly_score:.3f} exceeded threshold {result.threshold:.3f}; "
            f"{len(critical_features)} behavioral feature(s) exceeded 3 standard deviations above "
            f"the normal baseline, led by {lead_label} "
            f"(z={lead_z:.2f}). Deterministic rule mapping assigned "
            f"'{category}' at {severity} severity."
        )

    top_labels = ", ".join(
        f"{item['label']} ({item['value']:.2f}, z={float(item.get('z_score', 0.0) or 0.0):+.2f})"
        for item in ranked[:3]
    )
    explanation = (
        f"Isolation Forest ({result.model_version}) flagged deviation from the synthetic normal "
        f"baseline (score {result.anomaly_score:.3f}, threshold-margin confidence "
        f"{result.confidence:.3f}). Primary behavioral deviations: {top_labels or 'none'}. "
        f"Scenario tag: {scenario_tag}. This is an anomaly indicator in a synthetic simulation, "
        f"not evidence of a confirmed compromise."
    )
    return ClassificationResult(
        threat_category=category,
        severity=severity,
        classification_reason=reason,
        explanation=explanation,
    )
