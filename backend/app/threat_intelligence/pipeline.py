"""Stage 5.8: End-to-end Phase 5 threat-intelligence-to-response pipeline."""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime
from typing import Any, Mapping

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.sentinel import NetworkNode
from app.threat_intelligence.correlation import ThreatCorrelationService
from app.threat_intelligence.enrichment import IOCEnrichmentService
from app.threat_intelligence.incidents import Phase5IncidentService
from app.threat_intelligence.ml_adapter import (
    Phase5MLAdapter,
    _normalize_timestamp_input,
    get_phase5_ml_adapter,
)
from app.threat_intelligence.models import Phase5Assessment
from app.threat_intelligence.recommendations import ThreatAssessmentService
from app.threat_intelligence.repositories import ThreatIntelRepository, record_phase5_audit
from app.threat_intelligence.response import Phase5ResponseService
from app.threat_intelligence.schemas import CorrelationRequest

logger = logging.getLogger(__name__)


class Phase5Pipeline:
    """Orchestrates observable detection -> ML assessment -> correlation -> incident -> assessment."""

    def __init__(self, *, ml_adapter: Phase5MLAdapter | None = None) -> None:
        self.repo = ThreatIntelRepository()
        self.enrichment = IOCEnrichmentService()
        self.correlation = ThreatCorrelationService()
        self.incidents = Phase5IncidentService()
        self.assessments = ThreatAssessmentService(llm_enabled=False)
        self.response = Phase5ResponseService()
        self._ml_adapter = ml_adapter

    @property
    def ml_adapter(self) -> Phase5MLAdapter:
        if self._ml_adapter is None:
            self._ml_adapter = get_phase5_ml_adapter()
        return self._ml_adapter

    def process_observable_event(
        self,
        db: Session,
        *,
        features: Mapping[str, Any] | None = None,
        anomaly_score: float | None = None,
        node_id: int | None = None,
        node_type: str | None = None,
        timestamp_utc: datetime | str | None = None,
        detection_id: int | None = None,
        telemetry_event_id: int | None = None,
        source_ip: str | None = None,
        destination_ip: str | None = None,
        domain: str | None = None,
        url: str | None = None,
        file_hash: str | None = None,
        actor: str = "system",
    ) -> dict[str, Any]:
        started = time.perf_counter()
        warnings: list[str] = []

        if anomaly_score is None and features is None:
            raise ValueError("Either features or anomaly_score must be provided.")
        if anomaly_score is not None:
            score_val = float(anomaly_score)
            if not (0.0 <= score_val <= 1.0):
                raise ValueError("anomaly_score must be between 0.0 and 1.0.")

        resolved_node_type = node_type
        node_found: bool | None = None
        if node_id is not None:
            node = db.get(NetworkNode, node_id)
            if node is None:
                node_found = False
                warnings.append(f"node_id={node_id} not found in Digital Twin; using fallback conditioning.")
            else:
                node_found = True
                if resolved_node_type is None:
                    resolved_node_type = node.node_type

        parsed_ts, ts_warning = _normalize_timestamp_input(timestamp_utc)
        if ts_warning:
            warnings.append(ts_warning)

        ml_assessment: dict[str, Any]
        if features is not None:
            ml_res = self.ml_adapter.evaluate_observable(
                features,
                node_type=resolved_node_type,
                timestamp_utc=parsed_ts,
            )
            ml_assessment = ml_res.to_dict()
            score = float(ml_res.anomaly_score)
            if ml_res.is_fallback and ml_res.fallback_reason:
                warnings.append(f"ML fallback active: {ml_res.fallback_reason}")
            if ml_res.missing_features:
                warnings.append(
                    f"Missing/non-finite features filled via validation fallback: {', '.join(ml_res.missing_features)}"
                )
        else:
            score = float(anomaly_score)
            ml_assessment = {
                "model_name": "external-anomaly-score",
                "model_version": "caller-supplied",
                "detector_model_version": "caller-supplied",
                "adapter_bundle_version": None,
                "training_dataset_id": None,
                "training_seed": None,
                "is_fallback": False,
                "fallback_reason": None,
                "conditioning_fallback_used": False,
                "conditioning_fallback_reason": None,
                "requested_node_type": resolved_node_type,
                "requested_temporal_regime": None,
                "selected_profile_scope": None,
                "selected_profile_key": None,
                "anomaly_score": score,
                "threshold": None,
                "is_anomaly": None,
                "confidence": None,
                "calibrated_probability": None,
                "calibration_method": None,
                "calibration_split": None,
                "probability_epistemic_note": None,
                "risk_band": "UNKNOWN",
                "risk_band_reference_population": None,
                "risk_band_sample_count": None,
                "risk_band_details": {"risk_band": "UNKNOWN", "reason": "Caller supplied raw score without features."},
                "node_type_used": resolved_node_type,
                "temporal_regime": None,
                "conditioning_context": {},
                "missing_features": [],
                "feature_validation_fallback": False,
                "explanation": {},
            }

        corr_req = CorrelationRequest(
            detection_id=detection_id,
            telemetry_event_id=telemetry_event_id,
            node_id=node_id if node_found is not False else None,
            source_ip=source_ip,
            destination_ip=destination_ip,
            domain=domain,
            url=url,
            file_hash=file_hash,
            anomaly_score=score,
        )
        correlations = self.correlation.correlate(db, corr_req, actor=actor)

        incidents = []
        assessments = []
        for corr in correlations:
            if corr.match_type != "no_match":
                inc, created = self.incidents.create_from_correlation(db, corr, actor=actor)
                if created and features is not None:
                    self.incidents.add_evidence(
                        db,
                        inc.incident_uid,
                        {
                            "type": "ml_assessment",
                            "model_name": ml_assessment["model_name"],
                            "model_version": ml_assessment["model_version"],
                            "detector_model_version": ml_assessment.get("detector_model_version"),
                            "adapter_bundle_version": ml_assessment.get("adapter_bundle_version"),
                            "training_dataset_id": ml_assessment.get("training_dataset_id"),
                            "is_fallback": ml_assessment["is_fallback"],
                            "conditioning_fallback_used": ml_assessment.get("conditioning_fallback_used", False),
                            "conditioning_fallback_reason": ml_assessment.get("conditioning_fallback_reason"),
                            "selected_profile_scope": ml_assessment.get("selected_profile_scope"),
                            "selected_profile_key": ml_assessment.get("selected_profile_key"),
                            "anomaly_score": ml_assessment["anomaly_score"],
                            "calibrated_probability": ml_assessment["calibrated_probability"],
                            "calibration_method": ml_assessment.get("calibration_method"),
                            "risk_band": ml_assessment["risk_band"],
                            "node_type_used": ml_assessment["node_type_used"],
                            "missing_features": ml_assessment.get("missing_features", []),
                            "feature_validation_fallback": ml_assessment.get("feature_validation_fallback", False),
                            "direct_anomaly_drivers": ml_assessment["explanation"].get("direct_anomaly_drivers", []),
                        },
                        actor=actor,
                    )
                if created:
                    asm = self.assessments.assess_incident(db, inc.incident_uid, actor=actor, ml_context=ml_assessment)
                else:
                    existing_asm = db.scalar(
                        select(Phase5Assessment)
                        .where(Phase5Assessment.incident_id == inc.id)
                        .order_by(Phase5Assessment.created_at.desc())
                    )
                    asm = existing_asm or self.assessments.assess_incident(
                        db, inc.incident_uid, actor=actor, ml_context=ml_assessment
                    )
                incidents.append(inc)
                assessments.append(asm)

        latency_ms = round((time.perf_counter() - started) * 1000.0, 3)
        record_phase5_audit(
            db,
            actor=actor,
            action="pipeline.process",
            object_type="p5_pipeline",
            object_id=f"P5-PIPE-{uuid.uuid4().hex[:10].upper()}",
            details={
                "model_name": ml_assessment["model_name"],
                "is_fallback": ml_assessment["is_fallback"],
                "conditioning_fallback_used": ml_assessment.get("conditioning_fallback_used", False),
                "feature_validation_fallback": ml_assessment.get("feature_validation_fallback", False),
                "risk_band": ml_assessment["risk_band"],
                "correlation_count": len(correlations),
                "incident_count": len(incidents),
                "latency_ms": latency_ms,
            },
        )
        db.flush()
        logger.info(
            "Phase5Pipeline completed model=%s fallback=%s correlations=%d incidents=%d latency_ms=%.3f",
            ml_assessment["model_name"],
            ml_assessment["is_fallback"],
            len(correlations),
            len(incidents),
            latency_ms,
        )

        return {
            "status": "completed",
            "latency_ms": latency_ms,
            "anomaly_score": score,
            "ml_assessment": ml_assessment,
            "node_context": {
                "node_id": node_id,
                "node_found": node_found,
                "node_type": resolved_node_type,
            },
            "correlations": correlations,
            "incidents": incidents,
            "assessments": assessments,
            "warnings": warnings,
        }
