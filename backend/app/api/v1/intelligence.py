"""AI Decision Intelligence API."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.database.session import get_db
from app.ml.detector import get_detector
from app.models.sentinel import SecurityIncident
from app.schemas.sentinel import IntelligenceAssessmentResponse
from app.services.intelligence import build_intelligence_assessment
from app.services.queries import incident_to_out

router = APIRouter(prefix="/intelligence", tags=["intelligence"])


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
