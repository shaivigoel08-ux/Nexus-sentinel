"""AI Decision Intelligence API."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.database.session import get_db
from app.ml.detector import get_detector
from pydantic import BaseModel, Field
from app.models.sentinel import NetworkConnection, NetworkNode, SecurityIncident, ThreatDetection
from app.schemas.sentinel import IntelligenceAssessmentResponse
from app.services.intelligence import build_intelligence_assessment
from app.services.queries import incident_to_out
from sqlalchemy import select

router = APIRouter(prefix="/intelligence", tags=["intelligence"])


class InvestigateRequest(BaseModel):
    incident_id: int = Field(ge=1)
    question: str = Field(min_length=1, max_length=600)


@router.get("/investigation/{incident_id}")
def get_investigation(incident_id: int, db: Session = Depends(get_db)):
    incident = db.get(SecurityIncident, incident_id)
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")
    try:
        result = build_intelligence_assessment(db, incident)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    node = db.get(NetworkNode, incident.node_id) if incident.node_id else None
    blast_nodes: list[dict] = []
    if node:
        conns = list(
            db.scalars(
                select(NetworkConnection).where(
                    (NetworkConnection.source_id == node.id) | (NetworkConnection.target_id == node.id)
                )
            ).all()
        )
        other_ids = {c.target_id if c.source_id == node.id else c.source_id for c in conns}
        others = list(db.scalars(select(NetworkNode).where(NetworkNode.id.in_(other_ids))).all()) if other_ids else []
        blast_nodes = [
            {
                "id": n.id,
                "code": n.code,
                "name": n.name,
                "zone": n.zone,
                "criticality": n.criticality,
                "status": n.status,
                "risk_score": n.risk_score,
            }
            for n in others
        ]

    det = (
        db.scalars(
            select(ThreatDetection)
            .where(ThreatDetection.node_id == incident.node_id)
            .order_by(ThreatDetection.detected_at.desc())
            .limit(10)
        ).all()
        if incident.node_id
        else []
    )
    attack_chain = [
        {
            "step": idx + 1,
            "timestamp": d.detected_at.isoformat(),
            "stage": d.threat_category,
            "severity": d.severity,
            "score": d.anomaly_score,
            "description": d.explanation,
        }
        for idx, d in enumerate(reversed(list(det)))
    ]

    def _serialize_rec(r):
        if isinstance(r, (dict, str, int, float, bool)) or r is None:
            return r
        return {
            "id": getattr(r, "id", None),
            "title": getattr(r, "title", None) or getattr(r, "action_type", None) or str(r),
            "action_type": getattr(r, "action_type", None),
            "priority": getattr(r, "priority", None),
            "rationale": getattr(r, "rationale", None),
            "status": getattr(r, "status", None),
        }

    return {
        "incident": incident_to_out(db, incident).model_dump(mode="json"),
        "summary": result["summary"],
        "threat_classification": result["threat_classification"],
        "severity": result["severity"],
        "risk_score": result["risk_score"],
        "confidence": result["confidence"],
        "evidence": result["evidence"],
        "attack_chain": attack_chain,
        "blast_radius": {
            "primary_node": node.code if node else None,
            "affected_neighbors": len(blast_nodes),
            "nodes": blast_nodes,
        },
        "recommendations": [_serialize_rec(r) for r in (result.get("recommendations") or [])],
        "recovery_recommendations": [_serialize_rec(r) for r in (result.get("recovery_recommendations") or [])],
        "explanation_source": result["explanation_source"],
        "simulation_notice": result["simulation_notice"],
    }


@router.post("/investigate")
def investigate_incident(payload: InvestigateRequest, db: Session = Depends(get_db)):
    incident = db.get(SecurityIncident, payload.incident_id)
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")
    try:
        result = build_intelligence_assessment(db, incident)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    def _rec_label(r) -> str:
        if isinstance(r, str):
            return r
        if isinstance(r, dict):
            return str(r.get("title") or r.get("action") or r.get("action_type") or r)
        return str(getattr(r, "title", None) or getattr(r, "action_type", None) or getattr(r, "rationale", None) or r)

    q = payload.question.lower()
    if any(k in q for k in ("recommend", "contain", "action", "mitigat", "fix")):
        recs = result.get("recommendations") or []
        rec_text = "; ".join(_rec_label(r) for r in recs[:3]) if recs else "Monitor and isolate affected host."
        answer = f"Recommended response for {incident.incident_uid} ({result['severity']}): {rec_text}"
    elif any(k in q for k in ("impact", "blast", "business", "risk")):
        answer = (
            f"Risk score is {result['risk_score']}/100 ({result['severity']}). "
            f"Potential impact: {result.get('potential_business_impact', 'Elevated operational risk.')}"
        )
    elif any(k in q for k in ("recover", "restore", "rollback")):
        rrecs = result.get("recovery_recommendations") or []
        rtext = "; ".join(_rec_label(r) for r in rrecs[:3]) if rrecs else "Verify clean telemetry before restoring links."
        answer = f"Recovery guidance for {incident.incident_uid}: {rtext}"
    else:
        answer = (
            f"Assessment for {incident.incident_uid} [{result['threat_classification']} / {result['severity']}]: "
            f"{result['summary']} Confidence: {round(float(result['confidence']) * 100, 1)}%."
        )

    return {
        "incident_id": incident.id,
        "question": payload.question,
        "answer": answer,
        "explanation_source": result.get("explanation_source", "deterministic"),
        "confidence": float(result.get("confidence", 0.75)),
    }


@router.get("/assessment/{incident_id}", response_model=IntelligenceAssessmentResponse)
def get_assessment(incident_id: int, db: Session = Depends(get_db)):
    incident = db.get(SecurityIncident, incident_id)
    if not incident:
        raise HTTPException(status_code=404, detail="Incident not found")
    try:
        result = build_intelligence_assessment(db, incident)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {
        "incident": incident_to_out(db, incident).model_dump(mode="json"),
        "assessment": result["assessment"],
        "summary": result["summary"],
        "threat_classification": result["threat_classification"],
        "severity": result["severity"],
        "risk_score": result["risk_score"],
        "evidence": result["evidence"],
        "potential_business_impact": result["potential_business_impact"],
        "recommendations": result["recommendations"],
        "recovery_recommendations": result["recovery_recommendations"],
        "confidence": result["confidence"],
        "confidence_definition": result["confidence_definition"],
        "explanation_source": result["explanation_source"],
        "simulation_notice": result["simulation_notice"],
        "approval_status": result["approval_status"],
    }


@router.get("/model")
def model_information():
    metadata = get_detector().metadata()
    return {
        **metadata,
        "llm_explanation_enabled": settings.llm_enabled,
        "deterministic_fallback": True,
        "synthetic_training_only": True,
    }
