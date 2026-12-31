"""Phase 5 integration adapter for the frozen Phase 4 ML research candidate.

Consumes the approved Phase 4 candidate stack:
- ``NodeTypeConditionedDetector`` (conditioned Mahalanobis baseline)
- ``PlattCalibrator`` (fitted strictly on the calibration split)
- ``EmpiricalRiskBandMapper`` (fitted strictly on calibration normal scores)
- ``MahalanobisExplainer`` (signed precision-weighted + conditional-residual attribution)

Falls back deterministically to the legacy ``IsolationForest-SyntheticBaseline`` v1.0.0
(``get_detector()``) if the Phase 4 candidate cannot be initialized or fails on an input.
Fallback outputs are explicitly marked ``is_fallback=True`` with
``calibrated_probability=None`` and ``risk_band="UNKNOWN"``; fallback never claims to
be the Phase 4 candidate and never fabricates calibration or explanation values.
"""

from __future__ import annotations

import logging
import math
import threading
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any, Mapping

from app.ml.calibration import (
    PROBABILITY_EPISTEMIC_NOTE,
    EmpiricalRiskBandMapper,
    PlattCalibrator,
    build_phase44_dev_dataset,
    score_records,
)
from app.ml.conditioned import NodeTypeConditionedDetector
from app.ml.detector import DetectionResult, get_detector
from app.ml.explainability import MahalanobisExplainer
from app.ml.features import FEATURE_NAMES, FeatureValidationError, validate_features
from app.ml.phase4_3_research import to_conditioned_observations

logger = logging.getLogger(__name__)

PHASE4_CANDIDATE_NAME = "NodeTypeConditionedDetector"
PHASE4_CANDIDATE_VERSION = "4.4-dev-seed4600"


@dataclass(frozen=True)
class Phase5MLAssessment:
    """Structured ML assessment returned to the Phase 5 detection pipeline."""

    model_name: str
    model_version: str
    detector_model_version: str
    adapter_bundle_version: str | None
    training_dataset_id: str | None
    training_seed: int | None
    is_fallback: bool
    fallback_reason: str | None
    conditioning_fallback_used: bool
    conditioning_fallback_reason: str | None
    requested_node_type: str | None
    requested_temporal_regime: str | None
    selected_profile_scope: str | None
    selected_profile_key: str | None
    anomaly_score: float
    threshold: float
    is_anomaly: bool
    confidence: float
    calibrated_probability: float | None
    calibration_method: str | None
    calibration_split: str | None
    probability_epistemic_note: str | None
    risk_band: str
    risk_band_reference_population: str | None
    risk_band_sample_count: int | None
    risk_band_details: dict[str, Any]
    node_type_used: str | None
    temporal_regime: str | None
    conditioning_context: dict[str, Any]
    missing_features: list[str]
    feature_validation_fallback: bool
    explanation: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _inspect_missing_or_invalid_features(features: Mapping[str, Any]) -> list[str]:
    bad: list[str] = []
    for name in FEATURE_NAMES:
        if name not in features or features[name] is None:
            bad.append(name)
            continue
        try:
            val = float(features[name])
            if not math.isfinite(val):
                bad.append(name)
        except (TypeError, ValueError):
            bad.append(name)
    return bad


def _normalize_timestamp_input(timestamp_utc: datetime | str | None) -> tuple[datetime | None, str | None]:
    """Parse optional timestamp safely; returns (utc_dt, warning_or_none)."""
    if timestamp_utc is None:
        return None, None
    if isinstance(timestamp_utc, datetime):
        if timestamp_utc.tzinfo is None:
            return timestamp_utc.replace(tzinfo=timezone.utc), None
        return timestamp_utc.astimezone(timezone.utc), None
    if isinstance(timestamp_utc, str):
        raw = timestamp_utc.strip()
        if not raw:
            return None, "Empty timestamp string supplied; temporal context omitted."
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        try:
            parsed = datetime.fromisoformat(raw)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed.astimezone(timezone.utc), None
        except ValueError:
            return None, f"Invalid timestamp '{timestamp_utc}'; temporal context omitted."
    return None, "Unsupported timestamp type; temporal context omitted."


class Phase5MLAdapter:
    """Thread-safe adapter bridging Phase 4 research models into Phase 5."""

    def __init__(
        self,
        *,
        seed: int = 4600,
        force_fallback: bool = False,
    ) -> None:
        self.seed = seed
        self.force_fallback = force_fallback
        self._lock = threading.Lock()
        self._initialized = False
        self._init_error: str | None = None
        self._detector: NodeTypeConditionedDetector | None = None
        self._calibrator: PlattCalibrator | None = None
        self._risk_mapper: EmpiricalRiskBandMapper | None = None
        self._explainer: MahalanobisExplainer | None = None
        self._training_dataset_id: str | None = None

    def _ensure_initialized(self) -> None:
        if self._initialized:
            return
        with self._lock:
            if self._initialized:
                return
            if self.force_fallback:
                self._init_error = "Forced fallback mode enabled."
                self._initialized = True
                return
            try:
                bundle = build_phase44_dev_dataset(seed=self.seed)
                node_meta = bundle["node_metadata"]
                train_obs = to_conditioned_observations(bundle["train_normal"], node_meta)

                detector = NodeTypeConditionedDetector()
                detector.fit(train_obs)

                cal_scores, cal_y, _ = score_records(bundle["calibration"], detector, node_meta)
                calibrator = PlattCalibrator().fit(cal_scores, cal_y, split_name="calibration")

                cal_normal_scores = cal_scores[cal_y == 0]
                risk_mapper = EmpiricalRiskBandMapper().fit(cal_normal_scores)

                self._detector = detector
                self._calibrator = calibrator
                self._risk_mapper = risk_mapper
                self._explainer = MahalanobisExplainer()
                self._training_dataset_id = str(bundle.get("dataset_uid") or f"DS-P44-DEV-{self.seed}")
                self._init_error = None
            except Exception as exc:  # pragma: no cover - defensive fallback path
                self._init_error = f"Phase 4 candidate initialization failed: {exc}"
                logger.warning("Phase5MLAdapter falling back to legacy detector: %s", self._init_error)
            finally:
                self._initialized = True

    def status(self) -> dict[str, Any]:
        """Return non-sensitive metadata describing the active detector and fallback state."""
        self._ensure_initialized()
        if self._detector is not None and self._init_error is None:
            inv = self._detector.profile_inventory()
            supported_types = [
                k for k, v in inv.get("node_types", {}).items() if v.get("supported")
            ]
            cal_split = self._calibrator.summary.split_name if (self._calibrator and self._calibrator.summary) else None
            rb_count = self._risk_mapper.normal_sample_count if self._risk_mapper else None
            return {
                "active_model": self._detector.model_name,
                "model_version": self._detector.model_version,
                "detector_model_version": self._detector.model_version,
                "adapter_bundle_version": PHASE4_CANDIDATE_VERSION,
                "training_dataset_id": self._training_dataset_id,
                "training_seed": self.seed,
                "is_fallback": False,
                "fallback_reason": None,
                "calibration_method": "platt",
                "calibration_split": cal_split,
                "risk_band_mapper": "empirical_normal_percentiles",
                "risk_band_reference_population": "calibration_normal",
                "risk_band_sample_count": rb_count,
                "explainer": "MahalanobisExplainer",
                "supported_node_types": supported_types,
                "seed": self.seed,
            }
        legacy = get_detector()
        legacy_meta = legacy.metadata()
        return {
            "active_model": legacy_meta.get("model_name", "IsolationForest-SyntheticBaseline"),
            "model_version": legacy_meta.get("model_version", "1.0.0"),
            "detector_model_version": legacy_meta.get("model_version", "1.0.0"),
            "adapter_bundle_version": None,
            "training_dataset_id": None,
            "training_seed": None,
            "is_fallback": True,
            "fallback_reason": self._init_error or "Phase 4 candidate unavailable.",
            "calibration_method": None,
            "calibration_split": None,
            "risk_band_mapper": None,
            "risk_band_reference_population": None,
            "risk_band_sample_count": None,
            "explainer": "IsolationForest-FeatureDeviation",
            "supported_node_types": [],
            "seed": self.seed,
        }

    def evaluate_observable(
        self,
        features: Mapping[str, Any],
        *,
        node_type: str | None = None,
        timestamp_utc: datetime | str | None = None,
    ) -> Phase5MLAssessment:
        """Evaluate observable telemetry features using Phase 4 candidate or deterministic fallback."""
        self._ensure_initialized()
        missing_features = _inspect_missing_or_invalid_features(features)
        try:
            validated = validate_features(features)
            validation_fallback = False
        except FeatureValidationError:
            validated = validate_features(features, fill_missing=True)
            validation_fallback = True

        parsed_ts, ts_warning = _normalize_timestamp_input(timestamp_utc)

        if (
            self._detector is not None
            and self._calibrator is not None
            and self._risk_mapper is not None
            and self._explainer is not None
            and self._init_error is None
        ):
            try:
                ctx = self._detector.resolve_context(node_type=node_type, timestamp_utc=parsed_ts)
                det_res: DetectionResult = self._detector.evaluate_with_context(
                    validated,
                    node_type=node_type,
                    timestamp_utc=parsed_ts,
                )
                cal_prob = float(self._calibrator.predict_proba([det_res.anomaly_score])[0])
                risk_details = self._risk_mapper.classify_detailed(det_res.anomaly_score)
                exp = self._explainer.explain(
                    self._detector,
                    validated,
                    node_type=node_type,
                    timestamp_utc=parsed_ts,
                )
                exp_dict = exp.to_dict()
                extra_notes: list[str] = []
                if ts_warning:
                    extra_notes.append(ts_warning)
                if validation_fallback:
                    extra_notes.append(
                        f"Missing or non-finite features ({', '.join(missing_features)}) were substituted via validation fallback; substituted values may affect the assessment."
                    )
                if extra_notes:
                    exp_dict.setdefault("limitations", [])
                    exp_dict["limitations"] = [*exp_dict["limitations"], *extra_notes]

                cal_split = self._calibrator.summary.split_name if self._calibrator.summary else "calibration"
                return Phase5MLAssessment(
                    model_name=det_res.model_name,
                    model_version=det_res.model_version,
                    detector_model_version=det_res.model_version,
                    adapter_bundle_version=PHASE4_CANDIDATE_VERSION,
                    training_dataset_id=self._training_dataset_id,
                    training_seed=self.seed,
                    is_fallback=False,
                    fallback_reason=None,
                    conditioning_fallback_used=bool(ctx.get("fallback_used", False)),
                    conditioning_fallback_reason=ctx.get("fallback_reason"),
                    requested_node_type=ctx.get("requested_node_type"),
                    requested_temporal_regime=ctx.get("requested_regime"),
                    selected_profile_scope=ctx.get("selected_scope"),
                    selected_profile_key=ctx.get("selected_key"),
                    anomaly_score=round(float(det_res.anomaly_score), 6),
                    threshold=round(float(det_res.threshold), 6),
                    is_anomaly=bool(det_res.is_anomaly),
                    confidence=round(float(det_res.confidence), 6),
                    calibrated_probability=round(cal_prob, 6),
                    calibration_method=self._calibrator.method,
                    calibration_split=cal_split,
                    probability_epistemic_note=PROBABILITY_EPISTEMIC_NOTE,
                    risk_band=str(risk_details.get("risk_band", "UNKNOWN")),
                    risk_band_reference_population="calibration_normal",
                    risk_band_sample_count=int(self._risk_mapper.normal_sample_count),
                    risk_band_details=risk_details,
                    node_type_used=ctx.get("selected_key"),
                    temporal_regime=ctx.get("requested_regime"),
                    conditioning_context=ctx,
                    missing_features=missing_features,
                    feature_validation_fallback=validation_fallback,
                    explanation=exp_dict,
                )
            except Exception as exc:
                fallback_reason = f"Phase 4 candidate evaluation failed: {exc}"
                logger.warning("Phase5MLAdapter runtime fallback triggered: %s", fallback_reason)
        else:
            fallback_reason = self._init_error or "Phase 4 candidate unavailable."

        return self._evaluate_legacy_fallback(
            validated,
            node_type=node_type,
            missing_features=missing_features,
            validation_fallback=validation_fallback,
            fallback_reason=fallback_reason,
            ts_warning=ts_warning,
        )

    def _evaluate_legacy_fallback(
        self,
        validated_features: Mapping[str, float],
        *,
        node_type: str | None,
        missing_features: list[str],
        validation_fallback: bool,
        fallback_reason: str,
        ts_warning: str | None,
    ) -> Phase5MLAssessment:
        legacy = get_detector()
        det_res = legacy.evaluate(validated_features)
        notes = [fallback_reason, "Calibrated probability and empirical risk band are unavailable in fallback mode."]
        if ts_warning:
            notes.append(ts_warning)
        if validation_fallback:
            notes.append(
                f"Missing or non-finite features ({', '.join(missing_features)}) were substituted via validation fallback; substituted values may affect the assessment."
            )
        return Phase5MLAssessment(
            model_name=det_res.model_name,
            model_version=det_res.model_version,
            detector_model_version=det_res.model_version,
            adapter_bundle_version=None,
            training_dataset_id=None,
            training_seed=None,
            is_fallback=True,
            fallback_reason=fallback_reason,
            conditioning_fallback_used=False,
            conditioning_fallback_reason=None,
            requested_node_type=node_type,
            requested_temporal_regime=None,
            selected_profile_scope="legacy_fallback",
            selected_profile_key=det_res.model_name,
            anomaly_score=round(float(det_res.anomaly_score), 6),
            threshold=round(float(det_res.threshold), 6),
            is_anomaly=bool(det_res.is_anomaly),
            confidence=round(float(det_res.confidence), 6),
            calibrated_probability=None,
            calibration_method=None,
            calibration_split=None,
            probability_epistemic_note=None,
            risk_band="UNKNOWN",
            risk_band_reference_population=None,
            risk_band_sample_count=None,
            risk_band_details={"risk_band": "UNKNOWN", "reason": fallback_reason},
            node_type_used=node_type,
            temporal_regime=None,
            conditioning_context={"selected_scope": "legacy_fallback", "fallback_used": True, "fallback_reason": fallback_reason},
            missing_features=missing_features,
            feature_validation_fallback=validation_fallback,
            explanation={
                "model_name": det_res.model_name,
                "model_version": det_res.model_version,
                "explanation_method": "isolation_forest_feature_contributions",
                "feature_contributions": det_res.feature_contributions,
                "limitations": notes,
            },
        )


_ADAPTER_LOCK = threading.Lock()
_DEFAULT_ADAPTER: Phase5MLAdapter | None = None


def get_phase5_ml_adapter() -> Phase5MLAdapter:
    """Return the process-wide cached Phase 5 ML adapter."""
    global _DEFAULT_ADAPTER
    with _ADAPTER_LOCK:
        if _DEFAULT_ADAPTER is None:
            _DEFAULT_ADAPTER = Phase5MLAdapter()
        return _DEFAULT_ADAPTER
