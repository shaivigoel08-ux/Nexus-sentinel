"""Deterministic AI decision intelligence with optional LLM explanation layer."""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.sentinel import (
    AIRecommendation,
    NetworkNode,
    RiskAssessment,
    SecurityIncident,
    ThreatDetection,
)

logger = logging.getLogger("nexus.intelligence")

SIMULATION_NOTICE = (
    "Synthetic simulation only. No real network device was contacted or modified. "
    "Anomalies indicate deviation from a synthetic baseline and do not confirm a breach."
)


def build_recommendations(
    incident: SecurityIncident,
    detection: ThreatDetection,
    assessment: RiskAssessment,
    node: NetworkNode,
) -> list[dict[str, Any]]:
    category = detection.threat_category
    if category == "Suspicious authentication activity":
        secondary = (
            "review_credentials",
            "Audit recent authentication records for this synthetic node and rotate demo credentials.",
            "Reduces persistent unauthorized access risk inside the simulated environment.",
        )
    elif category == "Unusual data transfer":
        secondary = (
            "throttle_traffic",
            "Apply a simulated egress rate limit to the affected node's outbound flows.",
            "Limits synthetic data exfiltration volume while preserving investigation visibility.",
        )
    else:
        secondary = (
            "throttle_traffic",
            "Apply a simulated traffic cap and inspect anomalous connection patterns.",
            "Reduces abnormal load on the simulated node without taking it fully offline.",
        )

    confidence = round(min(0.95, max(0.55, 0.55 + detection.anomaly_score * 0.35)), 3)
    return [
        {
            "incident_id": incident.id,
            "title": f"Simulate isolation of {node.code}",
            "action_type": "isolate_node",
            "rationale": (
                f"Detected {detection.severity.lower()} {category.lower()} with ML deviation index "
                f"{detection.anomaly_score:.3f} and risk score {assessment.risk_score:.1f}/100 on "
                f"{node.code} ({node.node_type}, {node.criticality}/5 criticality). Isolation prevents "
                f"further synthetic lateral propagation during the controlled exercise."
            ),
            "expected_impact": (
                "Affected node moves to 'isolated' status in the synthetic topology; its simulated "
                "connections are marked inactive until recovery. Requires explicit human approval."
            ),
            "priority": 1,
            "confidence": confidence,
            "approval_status": "pending",
        },
        {
            "incident_id": incident.id,
            "title": secondary[0].replace("_", " ").title(),
            "action_type": secondary[0],
            "rationale": secondary[1],
            "expected_impact": secondary[2],
            "priority": 2,
            "confidence": round(confidence * 0.9, 3),
            "approval_status": "pending",
        },
        {
            "incident_id": incident.id,
            "title": "Increase synthetic telemetry sampling",
            "action_type": "monitor_only",
            "rationale": (
                "Maintain heightened observation of the affected node and its direct neighbors to "
                "confirm whether the deviation subsides or recurs."
            ),
            "expected_impact": "No topology change; additional telemetry will be scored by the ML engine.",
            "priority": 3,
            "confidence": round(confidence * 0.85, 3),
            "approval_status": "pending",
        },
    ]


def _llm_summary(incident: SecurityIncident, detection: ThreatDetection, assessment: RiskAssessment) -> str | None:
    if not settings.llm_enabled:
        return None
    payload = {
        "model": settings.llm_model,
        "temperature": 0.2,
        "max_tokens": 180,
        "messages": [
            {
                "role": "system",
                "content": (
                    "You are a defensive SOC analyst writing a concise explanation for a synthetic "
                    "cybersecurity simulation. Use ONLY the supplied facts. Do not invent evidence, "
                    "do not claim a confirmed breach, and do not claim any action has been executed."
                ),
            },
            {
                "role": "user",
                "content": json.dumps(
                    {
                        "incident": incident.incident_uid,
                        "threat_category": detection.threat_category,
                        "severity": detection.severity,
                        "anomaly_score": detection.anomaly_score,
                        "confidence": detection.confidence,
                        "risk_score": assessment.risk_score,
                        "evidence": [item["fact"] for item in assessment.evidence],
                    }
                ),
            },
        ],
    }
    url = settings.llm_base_url.rstrip("/")
    if not url.endswith("/chat/completions"):
        url += "/chat/completions"
    try:
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {settings.llm_api_key}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=settings.llm_timeout_seconds) as response:
            body = json.loads(response.read().decode("utf-8"))
        text = body["choices"][0]["message"]["content"].strip()
        return text[:1200] if text else None
    except (urllib.error.URLError, KeyError, IndexError, ValueError, TimeoutError) as exc:
        logger.warning("LLM explanation unavailable, using deterministic fallback: %s", type(exc).__name__)
        return None


def deterministic_summary(
    incident: SecurityIncident,
    detection: ThreatDetection,
    assessment: RiskAssessment,
    node: NetworkNode,
) -> str:
    return (
        f"Incident {incident.incident_uid} concerns synthetic node {node.code} ({node.node_type}, "
        f"zone {node.zone}). The Isolation Forest detector ({detection.model_version}) produced an "
        f"anomaly deviation index of {detection.anomaly_score:.3f} against a threshold of "
        f"{detection.threshold:.3f}; deterministic rules classified the behavior as "
        f"'{detection.threat_category}' with {detection.severity} severity. Explainable risk scoring "
        f"yielded {assessment.risk_score:.1f}/100 ({assessment.risk_category}). {detection.explanation}"
    )


def potential_business_impact(node: NetworkNode, assessment: RiskAssessment) -> str:
    return (
        f"Within this synthetic environment, abnormal behavior on {node.code} ({node.node_type}, "
        f"criticality {node.criticality}/5, exposure {node.exposure:.2f}) could affect dependent "
        f"services if the deviation persisted. Risk category: {assessment.risk_category} "
        f"({assessment.risk_score:.1f}/100). No production business impact is modeled or measured."
    )


def build_intelligence_assessment(db: Session, incident: SecurityIncident) -> dict[str, Any]:
    node = db.get(NetworkNode, incident.node_id)
    detection = db.get(ThreatDetection, incident.detection_id)
    if not node or not detection:
        raise ValueError("Incident is missing linked node or detection records")

    assessment = db.scalar(select(RiskAssessment).where(RiskAssessment.incident_id == incident.id))
    if not assessment:
        from app.services.risk import compute_risk_assessment

        computed = compute_risk_assessment(db, node, detection)
        assessment = RiskAssessment(
            incident_id=incident.id,
            node_id=node.id,
            risk_score=computed["risk_score"],
            risk_category=computed["risk_category"],
            explanation=computed["explanation"],
            evidence=computed["evidence"],
        )
        db.add(assessment)
        db.commit()
        db.refresh(assessment)

    recommendations = db.scalars(
        select(AIRecommendation)
        .where(AIRecommendation.incident_id == incident.id)
        .order_by(AIRecommendation.priority)
    ).all()

    base_summary = deterministic_summary(incident, detection, assessment, node)
    llm_text = _llm_summary(incident, detection, assessment)
    summary = f"{llm_text}\n\nDeterministic assessment: {base_summary}" if llm_text else base_summary

    approval = (
        "approved" if any(a.status == "completed" for a in incident.actions)
        else "rejected" if any(a.status == "rejected" for a in incident.actions)
        else "pending"
    )
    recovery_steps = [
        f"Verify {node.code} telemetry has returned to the synthetic normal baseline after isolation.",
        "Review associated audit logs and correlated detections before restoring connectivity.",
        "Restore synthetic connections and reset node status to healthy via the simulated recovery action.",
        "Re-run held-out ML evaluation before changing detection thresholds in production deployments.",
    ]
    return {
        "summary": summary,
        "explanation_source": "llm" if llm_text else "deterministic",
        "threat_classification": detection.threat_category,
        "severity": incident.severity,
        "risk_score": assessment.risk_score,
        "evidence": assessment.evidence,
        "potential_business_impact": potential_business_impact(node, assessment),
        "recommendations": recommendations,
        "recovery_recommendations": recovery_steps,
        "confidence": detection.confidence,
        "confidence_definition": detection.confidence_definition,
        "simulation_notice": SIMULATION_NOTICE,
        "approval_status": approval,
        "assessment": assessment,
    }
