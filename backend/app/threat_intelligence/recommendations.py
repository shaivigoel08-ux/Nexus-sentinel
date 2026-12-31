"""Stage 5.5: Evidence-backed deterministic threat assessment & defensive recommendations."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.sentinel import NetworkNode, ThreatDetection
from app.threat_intelligence.models import (
    IOCEnrichmentRecord,
    Phase5Assessment,
    Phase5Incident,
    ThreatCorrelation,
    ThreatIndicator,
    utcnow,
)
from app.threat_intelligence.repositories import record_phase5_audit


class ThreatAssessmentService:
    """Produces deterministic, evidence-backed threat assessments and recommendations.

    Optional LLM enrichment is disabled by default and has zero execution authority.
    """

    def __init__(self, *, llm_enabled: bool = False) -> None:
        self.llm_enabled = llm_enabled

    def assess_incident(
        self,
        db: Session,
        incident_uid: str,
        *,
        actor: str = "system",
        ml_context: dict[str, Any] | None = None,
    ) -> Phase5Assessment:
        inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == incident_uid))
        if inc is None:
            raise LookupError(f"Incident '{incident_uid}' not found.")

        corr = db.get(ThreatCorrelation, inc.correlation_id) if inc.correlation_id else None
        ind = db.get(ThreatIndicator, corr.indicator_id) if (corr and corr.indicator_id) else None
        node = db.get(NetworkNode, inc.source_node_id) if inc.source_node_id else None
        det = db.get(ThreatDetection, inc.detection_id) if inc.detection_id else None
        enrichment = (
            db.scalar(
                select(IOCEnrichmentRecord)
                .where(IOCEnrichmentRecord.indicator_id == ind.id)
                .order_by(IOCEnrichmentRecord.enriched_at.desc())
            )
            if ind is not None
            else None
        )

        missing_evidence: list[str] = []
        if corr is None or corr.match_type == "no_match":
            missing_evidence.append("No active threat-intelligence IOC correlation linked.")
        if ind is None:
            missing_evidence.append("No normalized IOC record linked.")
        if enrichment is None:
            missing_evidence.append("No IOC enrichment record available.")
        if node is None:
            missing_evidence.append("No Digital Twin network node metadata linked.")
        if det is None and ml_context is None:
            missing_evidence.append("No ML detection record linked.")
        if ml_context and (ml_context.get("missing_features") or ml_context.get("feature_validation_fallback")):
            missing_list = ", ".join(ml_context.get("missing_features") or []) or "unspecified"
            missing_evidence.append(
                f"ML input had missing/non-finite features ({missing_list}) substituted via validation fallback; substituted features may affect the assessment."
            )

        # Risk & confidence grounded strictly in observed evidence
        base_risk = float(inc.risk_score)
        node_crit = int(node.criticality) if node else 2
        corr_score = float(corr.correlation_score) if corr else 0.0
        det_score = float(det.anomaly_score) if det else float((ml_context or {}).get("anomaly_score") or 0.0)
        risk_score = round(min(100.0, max(base_risk, (0.5 * corr_score + 0.3 * det_score + 0.05 * node_crit) * 100.0)), 2)

        evidence_count = max(0, 5 - len(missing_evidence))
        confidence = round(min(0.99, max(0.15, 0.25 + 0.12 * evidence_count + 0.15 * corr_score)), 4)

        if risk_score >= 80.0:
            priority = "P1"
        elif risk_score >= 60.0:
            priority = "P2"
        elif risk_score >= 40.0:
            priority = "P3"
        else:
            priority = "P4"

        # MITRE ATT&CK mapping strictly when supported by actual evidence
        mitre: list[dict[str, Any]] = []
        ev_blob = " ".join(
            [
                inc.title.lower(),
                inc.description.lower(),
                (det.threat_category.lower() if det else ""),
                (corr.matched_field.lower() if corr and corr.matched_field else ""),
            ]
        )
        if "auth" in ev_blob or "credential" in ev_blob or "brute" in ev_blob:
            mitre.append(
                {
                    "technique_id": "T1110",
                    "name": "Brute Force",
                    "evidence_basis": "Authentication/credential anomaly signal present in incident context.",
                }
            )
        if "lateral" in ev_blob or "remote" in ev_blob or "policy" in ev_blob:
            mitre.append(
                {
                    "technique_id": "T1021",
                    "name": "Remote Services",
                    "evidence_basis": "Lateral movement or policy-violation indicator present in incident context.",
                }
            )
        if "exfil" in ev_blob or "data transfer" in ev_blob:
            mitre.append(
                {
                    "technique_id": "T1041",
                    "name": "Exfiltration Over C2 Channel",
                    "evidence_basis": "Unusual outbound data transfer signal present in incident context.",
                }
            )
        if corr is not None and corr.match_type in ("direct_ioc_match", "simulated_intelligence") and corr.matched_field in ("destination_ip", "domain", "url"):
            mitre.append(
                {
                    "technique_id": "T1071",
                    "name": "Application Layer Protocol",
                    "evidence_basis": f"Observable {corr.matched_field} matched indicator {ind.indicator_uid if ind else 'unknown'}.",
                }
            )

        recommendations: list[dict[str, Any]] = []
        alternatives: list[dict[str, Any]] = []

        if corr is not None and corr.matched_value and corr.match_type != "no_match":
            recommendations.append(
                {
                    "action_type": "block_ioc",
                    "target_ref": corr.matched_value,
                    "risk_level": "MEDIUM",
                    "requires_approval": True,
                    "simulated_only": True,
                    "rationale": f"Matched observable {corr.matched_field}='{corr.matched_value}' (score={corr_score:.2f}).",
                }
            )
            alternatives.append(
                {
                    "action_type": "denylist_ioc",
                    "target_ref": corr.matched_value,
                    "risk_level": "LOW",
                    "requires_approval": True,
                    "simulated_only": True,
                    "rationale": "Lower-impact simulated denylist logging before hard policy block.",
                }
            )

        if node is not None:
            if risk_score >= 70.0:
                recommendations.append(
                    {
                        "action_type": "isolate_node",
                        "target_ref": node.code,
                        "risk_level": "HIGH",
                        "requires_approval": True,
                        "simulated_only": True,
                        "rationale": f"Elevated risk_score={risk_score:.1f} on asset {node.code} (criticality={node.criticality}).",
                    }
                )
                alternatives.append(
                    {
                        "action_type": "increase_monitoring",
                        "target_ref": node.code,
                        "risk_level": "LOW",
                        "requires_approval": True,
                        "simulated_only": True,
                        "rationale": "Non-disruptive enhanced simulated telemetry collection while investigating.",
                    }
                )
            else:
                recommendations.append(
                    {
                        "action_type": "increase_monitoring",
                        "target_ref": node.code,
                        "risk_level": "LOW",
                        "requires_approval": True,
                        "simulated_only": True,
                        "rationale": f"Moderate risk_score={risk_score:.1f}; observe asset {node.code} before isolation.",
                    }
                )
                alternatives.append(
                    {
                        "action_type": "quarantine_asset",
                        "target_ref": node.code,
                        "risk_level": "HIGH",
                        "requires_approval": True,
                        "simulated_only": True,
                        "rationale": "Escalate to simulated quarantine if additional correlated alerts appear.",
                    }
                )

        if not recommendations:
            recommendations.append(
                {
                    "action_type": "increase_monitoring",
                    "target_ref": inc.incident_uid,
                    "risk_level": "LOW",
                    "requires_approval": True,
                    "simulated_only": True,
                    "rationale": "Insufficient IOC/asset evidence for containment; recommend enhanced monitoring.",
                }
            )

        ml_note = ""
        if ml_context:
            ml_model = ml_context.get("model_name", "unknown")
            ml_band = ml_context.get("risk_band", "UNKNOWN")
            cal_prob = ml_context.get("calibrated_probability")
            prob_txt = f", calibrated_prob={cal_prob:.3f}" if isinstance(cal_prob, (int, float)) else ""
            ml_note = f" ML={ml_model} (fallback={bool(ml_context.get('is_fallback'))}, risk_band={ml_band}{prob_txt})."

        summary = (
            f"Deterministic assessment for {inc.incident_uid}: risk_score={risk_score:.1f}, "
            f"priority={priority}, confidence={confidence:.2f}, evidence_items={evidence_count}/5.{ml_note} "
            "All recommended actions are simulated and require explicit analyst approval."
        )
        rationale = (
            f"Assessment grounded in {evidence_count} verified evidence source(s); "
            f"missing_evidence={len(missing_evidence)} item(s). "
            "No threat actors, IOC reputations, or compromise impacts were fabricated."
        )

        assessment = Phase5Assessment(
            assessment_uid=f"P5-ASM-{uuid.uuid4().hex[:10].upper()}",
            incident_id=inc.id,
            risk_score=risk_score,
            confidence=confidence,
            priority=priority,
            summary=summary,
            rationale=rationale,
            missing_evidence_json=missing_evidence,
            recommendations_json=recommendations,
            alternative_recommendations_json=alternatives,
            mitre_techniques_json=mitre,
            is_deterministic=True,
            llm_used=False,
            created_at=utcnow(),
        )
        db.add(assessment)
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="assessment.create",
            object_type="p5_assessment",
            object_id=assessment.assessment_uid,
            details={
                "incident_uid": inc.incident_uid,
                "risk_score": risk_score,
                "priority": priority,
                "llm_used": False,
                "ml_model": (ml_context or {}).get("model_name"),
                "ml_is_fallback": (ml_context or {}).get("is_fallback"),
                "conditioning_fallback_used": (ml_context or {}).get("conditioning_fallback_used"),
                "feature_validation_fallback": (ml_context or {}).get("feature_validation_fallback"),
            },
        )
        return assessment
