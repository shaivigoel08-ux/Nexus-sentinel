"""Versioned FastAPI endpoints for Phase 5 Threat Intelligence, Incidents, Response & Audit."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.security import verify_analyst_token
from app.database.session import get_db
from app.services.queries import paginate
from app.threat_intelligence.audit import Phase5AuditService
from app.threat_intelligence.correlation import ThreatCorrelationService
from app.threat_intelligence.enrichment import IOCEnrichmentService
from app.threat_intelligence.incidents import InvalidLifecycleTransitionError, Phase5IncidentService
from app.threat_intelligence.ioc_utils import IOCValidationError
from app.threat_intelligence.ml_adapter import get_phase5_ml_adapter
from app.threat_intelligence.pipeline import Phase5Pipeline
from app.threat_intelligence.recommendations import ThreatAssessmentService
from app.threat_intelligence.repositories import ThreatIntelRepository
from app.threat_intelligence.response import Phase5ResponseService, ResponsePolicyError
from app.threat_intelligence.schemas import (
    BulkIOCIngestRequest,
    CorrelationRequest,
    IOCIn,
    IOCStatusUpdateRequest,
    Phase5IncidentAssignRequest,
    Phase5IncidentCreate,
    Phase5IncidentNoteRequest,
    Phase5IncidentTransitionRequest,
    Phase5ResponseDecisionRequest,
    Phase5ResponseRequest,
    PipelineProcessRequest,
    ThreatIndicatorOut,
    ThreatSourceCreate,
    ThreatSourceOut,
)

router = APIRouter(prefix="/threat-intel", tags=["threat-intelligence"])

_repo = ThreatIntelRepository()
_enrich = IOCEnrichmentService()
_corr = ThreatCorrelationService()
_inc = Phase5IncidentService()
_assess = ThreatAssessmentService(llm_enabled=False)
_resp = Phase5ResponseService()
_audit = Phase5AuditService()
_pipeline = Phase5Pipeline()


def _require_analyst(x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token")) -> str:
    return verify_analyst_token(x_analyst_token)


@router.get("/sources")
def list_sources(
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    rows = _repo.list_sources(db)
    return {"items": [ThreatSourceOut.model_validate(r).model_dump(mode="json") for r in rows]}


@router.post("/sources", status_code=status.HTTP_201_CREATED)
def create_source(
    payload: ThreatSourceCreate,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        src = _repo.create_source(db, payload, actor=actor)
        db.commit()
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return ThreatSourceOut.model_validate(src).model_dump(mode="json")


@router.get("/indicators")
def list_indicators(
    ioc_type: Optional[str] = Query(default=None, max_length=16),
    status_filter: Optional[str] = Query(default=None, alias="status", max_length=16),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    rows, total = _repo.list_indicators(db, ioc_type=ioc_type, status=status_filter, page=page, page_size=page_size)
    return {
        "items": [ThreatIndicatorOut.model_validate(r).model_dump(mode="json") for r in rows],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/indicators/lookup")
def lookup_indicator(
    ioc_type: str = Query(..., min_length=2, max_length=16),
    value: str = Query(..., min_length=1, max_length=1024),
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        ind = _repo.lookup_ioc(db, ioc_type, value)
    except IOCValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if ind is None:
        raise HTTPException(status_code=404, detail="Indicator not found")
    return ThreatIndicatorOut.model_validate(ind).model_dump(mode="json")


@router.post("/indicators", status_code=status.HTTP_201_CREATED)
def ingest_indicator(
    payload: IOCIn,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        ind, created = _repo.ingest_ioc(db, payload, actor=actor)
        db.commit()
    except IOCValidationError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {
        "created": created,
        "indicator": ThreatIndicatorOut.model_validate(ind).model_dump(mode="json"),
    }


@router.post("/indicators/bulk")
def bulk_ingest_indicators(
    payload: BulkIOCIngestRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    result = _repo.bulk_ingest_iocs(db, payload.indicators, actor=actor)
    db.commit()
    return result


@router.patch("/indicators/{indicator_uid}/status")
def update_indicator_status(
    indicator_uid: str,
    payload: IOCStatusUpdateRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        ind = _repo.update_indicator_status(db, indicator_uid, payload.status, actor=actor)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return ThreatIndicatorOut.model_validate(ind).model_dump(mode="json")


@router.post("/indicators/{indicator_uid}/enrich")
def enrich_indicator(
    indicator_uid: str,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        rec = _enrich.enrich_indicator(db, indicator_uid, actor=actor)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {
        "enrichment_uid": rec.enrichment_uid,
        "adapter_name": rec.adapter_name,
        "is_simulated": rec.is_simulated,
        "normalized_confidence": rec.normalized_confidence,
        "freshness_status": rec.freshness_status,
        "related_iocs": rec.related_iocs_json,
        "threat_actors": rec.threat_actors_json,
        "campaigns": rec.campaigns_json,
        "summary": rec.summary,
        "enriched_at": rec.enriched_at.isoformat(),
    }


@router.get("/indicators/{indicator_uid}/enrichments")
def list_indicator_enrichments(
    indicator_uid: str,
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        rows = _enrich.get_enrichment_history(db, indicator_uid)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {
        "items": [
            {
                "enrichment_uid": r.enrichment_uid,
                "adapter_name": r.adapter_name,
                "is_simulated": r.is_simulated,
                "normalized_confidence": r.normalized_confidence,
                "freshness_status": r.freshness_status,
                "summary": r.summary,
                "enriched_at": r.enriched_at.isoformat(),
            }
            for r in rows
        ]
    }


@router.post("/correlate")
def correlate_observables(
    payload: CorrelationRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    corrs = _corr.correlate(db, payload, actor=actor)
    db.commit()
    return {
        "items": [
            {
                "correlation_uid": c.correlation_uid,
                "match_type": c.match_type,
                "matched_field": c.matched_field,
                "matched_value": c.matched_value,
                "correlation_score": c.correlation_score,
                "status": c.status,
                "evidence": c.evidence_json,
                "explanation": c.explanation,
            }
            for c in corrs
        ]
    }


@router.get("/correlations")
def list_correlations(
    match_type: Optional[str] = Query(default=None, max_length=32),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    rows, total = _corr.list_correlations(db, match_type=match_type, page=page, page_size=page_size)
    return {
        "items": [
            {
                "correlation_uid": c.correlation_uid,
                "match_type": c.match_type,
                "matched_field": c.matched_field,
                "matched_value": c.matched_value,
                "correlation_score": c.correlation_score,
                "status": c.status,
                "explanation": c.explanation,
                "created_at": c.created_at.isoformat(),
            }
            for c in rows
        ],
        "pagination": paginate(total, page, page_size),
    }


@router.post("/incidents", status_code=status.HTTP_201_CREATED)
def create_incident(
    payload: Phase5IncidentCreate,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    inc, created = _inc.create_incident(db, payload, actor=actor)
    db.commit()
    return {
        "created": created,
        "incident": {
            "id": inc.id,
            "incident_uid": inc.incident_uid,
            "title": inc.title,
            "severity": inc.severity,
            "priority": inc.priority,
            "risk_score": inc.risk_score,
            "status": inc.status,
        },
    }


@router.get("/incidents")
def list_incidents(
    status_filter: Optional[str] = Query(default=None, alias="status", max_length=32),
    severity: Optional[str] = Query(default=None, max_length=16),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    rows, total = _inc.list_incidents(db, status=status_filter, severity=severity, page=page, page_size=page_size)
    return {
        "items": [
            {
                "id": inc.id,
                "incident_uid": inc.incident_uid,
                "title": inc.title,
                "severity": inc.severity,
                "priority": inc.priority,
                "risk_score": inc.risk_score,
                "status": inc.status,
                "assigned_to": inc.assigned_to,
                "created_at": inc.created_at.isoformat(),
            }
            for inc in rows
        ],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/incidents/{incident_uid}")
def get_incident(
    incident_uid: str,
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    inc = _inc.get_incident(db, incident_uid)
    if inc is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    return {
        "id": inc.id,
        "incident_uid": inc.incident_uid,
        "title": inc.title,
        "description": inc.description,
        "severity": inc.severity,
        "priority": inc.priority,
        "risk_score": inc.risk_score,
        "status": inc.status,
        "assigned_to": inc.assigned_to,
        "evidence": inc.evidence_json,
        "notes": inc.notes_json,
        "timeline": inc.timeline_json,
        "created_at": inc.created_at.isoformat(),
    }


@router.post("/incidents/{incident_uid}/transition")
def transition_incident(
    incident_uid: str,
    payload: Phase5IncidentTransitionRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        inc = _inc.transition(db, incident_uid, payload.new_status, actor=actor, note=payload.note)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except InvalidLifecycleTransitionError as exc:
        db.commit()
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"incident_uid": inc.incident_uid, "status": inc.status, "timeline": inc.timeline_json}


@router.post("/incidents/{incident_uid}/assign")
def assign_incident(
    incident_uid: str,
    payload: Phase5IncidentAssignRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        inc = _inc.assign(db, incident_uid, payload.assigned_to, actor=actor)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"incident_uid": inc.incident_uid, "assigned_to": inc.assigned_to}


@router.post("/incidents/{incident_uid}/notes")
def add_incident_note(
    incident_uid: str,
    payload: Phase5IncidentNoteRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        inc = _inc.add_note(db, incident_uid, payload.note, actor=actor)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"incident_uid": inc.incident_uid, "notes": inc.notes_json}


@router.post("/incidents/{incident_uid}/assess")
def assess_incident(
    incident_uid: str,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        asm = _assess.assess_incident(db, incident_uid, actor=actor)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {
        "assessment_uid": asm.assessment_uid,
        "risk_score": asm.risk_score,
        "confidence": asm.confidence,
        "priority": asm.priority,
        "summary": asm.summary,
        "rationale": asm.rationale,
        "missing_evidence": asm.missing_evidence_json,
        "recommendations": asm.recommendations_json,
        "alternative_recommendations": asm.alternative_recommendations_json,
        "mitre_techniques": asm.mitre_techniques_json,
        "is_deterministic": asm.is_deterministic,
        "llm_used": asm.llm_used,
    }


@router.get("/incidents/{incident_uid}/report")
def export_incident_report(
    incident_uid: str,
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        return _audit.export_incident_report(db, incident_uid)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/response/catalogue")
def response_catalogue(_actor: str = Depends(_require_analyst)):
    return {"actions": _resp.get_catalogue(), "simulated_only": True}


@router.post("/response/request", status_code=status.HTTP_201_CREATED)
def request_response_action(
    payload: Phase5ResponseRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        exe, created = _resp.request_action(db, payload, actor=actor)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ResponsePolicyError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {
        "created": created,
        "execution_uid": exe.execution_uid,
        "status": exe.status,
        "simulated": exe.simulated,
        "action_type": exe.action_type,
        "target_ref": exe.target_ref,
    }


@router.post("/response/{execution_uid}/approve")
def approve_response_action(
    execution_uid: str,
    payload: Phase5ResponseDecisionRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        exe = _resp.approve_and_execute(
            db,
            execution_uid,
            actor=actor,
            reason=payload.reason,
            simulate_failure=payload.simulate_failure,
        )
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ResponsePolicyError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {
        "execution_uid": exe.execution_uid,
        "status": exe.status,
        "simulated": exe.simulated,
        "before_state": exe.before_state_json,
        "after_state": exe.after_state_json,
        "outcome_message": exe.outcome_message,
    }


@router.post("/response/{execution_uid}/reject")
def reject_response_action(
    execution_uid: str,
    payload: Phase5ResponseDecisionRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        exe = _resp.reject_action(db, execution_uid, actor=actor, reason=payload.reason)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ResponsePolicyError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"execution_uid": exe.execution_uid, "status": exe.status, "simulated": exe.simulated}


@router.post("/response/{execution_uid}/rollback")
def rollback_response_action(
    execution_uid: str,
    payload: Phase5ResponseDecisionRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        exe = _resp.rollback_action(db, execution_uid, actor=actor, reason=payload.reason)
        db.commit()
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ResponsePolicyError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {
        "execution_uid": exe.execution_uid,
        "status": exe.status,
        "simulated": exe.simulated,
        "after_state": exe.after_state_json,
        "outcome_message": exe.outcome_message,
    }


@router.get("/response/executions")
def list_response_executions(
    incident_id: Optional[int] = Query(default=None, ge=1),
    status_filter: Optional[str] = Query(default=None, alias="status", max_length=32),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    rows, total = _resp.list_executions(db, incident_id=incident_id, status=status_filter, page=page, page_size=page_size)
    return {
        "items": [
            {
                "execution_uid": r.execution_uid,
                "incident_id": r.incident_id,
                "action_type": r.action_type,
                "target_ref": r.target_ref,
                "status": r.status,
                "simulated": r.simulated,
                "requested_at": r.requested_at.isoformat(),
            }
            for r in rows
        ],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/audit")
def list_audit_events(
    action: Optional[str] = Query(default=None, max_length=64),
    object_type: Optional[str] = Query(default=None, max_length=64),
    object_id: Optional[str] = Query(default=None, max_length=128),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    rows, total = _audit.list_audit_events(db, action=action, object_type=object_type, object_id=object_id, page=page, page_size=page_size)
    return {
        "items": [
            {
                "event_uid": r.event_uid,
                "actor": r.actor,
                "action": r.action,
                "object_type": r.object_type,
                "object_id": r.object_id,
                "outcome": r.outcome,
                "details": r.details_json,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/effectiveness")
def effectiveness_metrics(
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    return _audit.compute_effectiveness_metrics(db)


@router.get("/ml/status")
def ml_adapter_status(_actor: str = Depends(_require_analyst)):
    return get_phase5_ml_adapter().status()


@router.post("/pipeline/process")
def process_pipeline_event(
    payload: PipelineProcessRequest,
    actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    try:
        out = _pipeline.process_observable_event(
            db,
            features=payload.features,
            anomaly_score=payload.anomaly_score,
            node_id=payload.node_id,
            node_type=payload.node_type,
            timestamp_utc=payload.timestamp_utc,
            detection_id=payload.detection_id,
            telemetry_event_id=payload.telemetry_event_id,
            source_ip=payload.source_ip,
            destination_ip=payload.destination_ip,
            domain=payload.domain,
            url=payload.url,
            file_hash=payload.file_hash,
            actor=actor,
        )
        db.commit()
    except (ValueError, IOCValidationError) as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    return {
        "status": out["status"],
        "latency_ms": out["latency_ms"],
        "anomaly_score": out["anomaly_score"],
        "ml_assessment": out["ml_assessment"],
        "node_context": out["node_context"],
        "warnings": out["warnings"],
        "correlations": [
            {
                "correlation_uid": c.correlation_uid,
                "match_type": c.match_type,
                "matched_field": c.matched_field,
                "matched_value": c.matched_value,
                "correlation_score": c.correlation_score,
                "status": c.status,
                "explanation": c.explanation,
            }
            for c in out["correlations"]
        ],
        "incidents": [
            {
                "id": inc.id,
                "incident_uid": inc.incident_uid,
                "title": inc.title,
                "severity": inc.severity,
                "priority": inc.priority,
                "risk_score": inc.risk_score,
                "status": inc.status,
            }
            for inc in out["incidents"]
        ],
        "assessments": [
            {
                "assessment_uid": a.assessment_uid,
                "risk_score": a.risk_score,
                "confidence": a.confidence,
                "priority": a.priority,
                "summary": a.summary,
                "missing_evidence": a.missing_evidence_json,
                "recommendations": a.recommendations_json,
                "mitre_techniques": a.mitre_techniques_json,
                "is_deterministic": a.is_deterministic,
                "llm_used": a.llm_used,
            }
            for a in out["assessments"]
        ],
    }
