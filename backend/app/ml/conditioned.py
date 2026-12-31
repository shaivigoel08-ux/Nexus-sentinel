"""Node-aware and temporal-conditioned anomaly detection architectures (Phase 4.3).

This module implements four lightweight, interpretable anomaly-detection
architectures built on top of ``RegularizedMahalanobisDetector``:

- Architecture A: ``GlobalConditionedDetector`` (global baseline)
- Architecture B: ``TemporalConditionedDetector`` (UTC temporal regime conditioning)
- Architecture C: ``NodeTypeConditionedDetector`` (node-type conditioning)
- Architecture D: ``HybridConditionedDetector`` (hierarchical node-type + temporal)

All detectors preserve the ``BaseAnomalyDetector`` and ``DetectionResult``
contracts, fit strictly on observable training-only normal features (never
ground-truth labels), and fall back deterministically to broader profiles when
metadata is missing, unknown, or below ``min_samples_per_group``.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Mapping, Sequence

import numpy as np

from app.ml.baselines import RegularizedMahalanobisDetector
from app.ml.detector import BaseAnomalyDetector, CONFIDENCE_DEFINITION, DetectionResult
from app.ml.features import FEATURE_NAMES, features_to_matrix
from app.telemetry_engine.temporal import TemporalConfig, active_maintenance_window, ensure_utc

TEMPORAL_REGIMES: tuple[str, ...] = (
    "maintenance_window",
    "peak_business_hours",
    "off_hours",
)

DEFAULT_MIN_SAMPLES_PER_GROUP = 25
DEFAULT_PEAK_START_HOUR_UTC = 8
DEFAULT_PEAK_END_HOUR_UTC = 18


class TemporalRegimeClassifier:
    """Deterministic UTC temporal regime classifier."""

    def __init__(
        self,
        temporal_config: TemporalConfig | None = None,
        *,
        peak_start_hour_utc: int = DEFAULT_PEAK_START_HOUR_UTC,
        peak_end_hour_utc: int = DEFAULT_PEAK_END_HOUR_UTC,
    ) -> None:
        self.temporal_config = temporal_config or TemporalConfig()
        self.peak_start_hour_utc = peak_start_hour_utc
        self.peak_end_hour_utc = peak_end_hour_utc

    def classify(self, timestamp_utc: datetime | str | None) -> str | None:
        """Classify a UTC timestamp into a temporal regime, or None if unavailable."""
        if timestamp_utc is None:
            return None
        if isinstance(timestamp_utc, str):
            raw = timestamp_utc.strip()
            if not raw:
                return None
            if raw.endswith("Z"):
                raw = raw[:-1] + "+00:00"
            try:
                parsed = datetime.fromisoformat(raw)
            except ValueError:
                return None
        elif isinstance(timestamp_utc, datetime):
            parsed = timestamp_utc
        else:
            return None

        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        utc_ts = ensure_utc(parsed)

        if active_maintenance_window(utc_ts, self.temporal_config):
            return "maintenance_window"
        if utc_ts.weekday() < 5 and self.peak_start_hour_utc <= utc_ts.hour <= self.peak_end_hour_utc:
            return "peak_business_hours"
        return "off_hours"


@dataclass(frozen=True)
class ConditionedObservation:
    """Training observation pairing observable features with static context."""

    features: Mapping[str, Any]
    node_type: str | None = None
    timestamp_utc: datetime | str | None = None
    temporal_regime: str | None = None


@dataclass
class ConditionedProfile:
    """Fitted statistical profile and detector for a conditioning slice."""

    scope: str
    key: str
    sample_count: int
    supported: bool
    feature_means: dict[str, float]
    feature_stds: dict[str, float]
    feature_medians: dict[str, float]
    feature_mads: dict[str, float]
    detector: RegularizedMahalanobisDetector | None = None

    def summary(self) -> dict[str, Any]:
        return {
            "scope": self.scope,
            "key": self.key,
            "sample_count": self.sample_count,
            "supported": self.supported,
            "feature_means": self.feature_means,
            "feature_stds": self.feature_stds,
            "feature_medians": self.feature_medians,
            "feature_mads": self.feature_mads,
        }


def _build_profile(
    scope: str,
    key: str,
    feature_rows: Sequence[Mapping[str, Any]],
    *,
    min_samples: int,
    ridge_alpha: float,
    default_threshold: float,
) -> ConditionedProfile:
    """Build summary statistics and a fitted Mahalanobis detector when supported."""
    n = len(feature_rows)
    if n == 0:
        return ConditionedProfile(
            scope=scope,
            key=key,
            sample_count=0,
            supported=False,
            feature_means={},
            feature_stds={},
            feature_medians={},
            feature_mads={},
            detector=None,
        )

    matrix = features_to_matrix(feature_rows)
    means = np.mean(matrix, axis=0)
    stds = np.std(matrix, axis=0)
    medians = np.median(matrix, axis=0)
    mads = np.median(np.abs(matrix - medians), axis=0)

    supported = n >= min_samples
    detector: RegularizedMahalanobisDetector | None = None
    if supported:
        detector = RegularizedMahalanobisDetector(
            regularization=ridge_alpha,
            threshold=default_threshold,
            min_samples=min(min_samples, n),
        )
        detector.fit(list(feature_rows))

    return ConditionedProfile(
        scope=scope,
        key=key,
        sample_count=n,
        supported=supported,
        feature_means={name: round(float(means[i]), 6) for i, name in enumerate(FEATURE_NAMES)},
        feature_stds={name: round(float(stds[i]), 6) for i, name in enumerate(FEATURE_NAMES)},
        feature_medians={name: round(float(medians[i]), 6) for i, name in enumerate(FEATURE_NAMES)},
        feature_mads={name: round(float(mads[i]), 6) for i, name in enumerate(FEATURE_NAMES)},
        detector=detector,
    )


class _BaseConditionedDetector(BaseAnomalyDetector):
    """Shared training, fallback resolution, and evaluation mechanics."""

    model_name = "ConditionedMahalanobis-Base"
    model_version = "1.0.0"

    def __init__(
        self,
        *,
        min_samples_per_group: int = DEFAULT_MIN_SAMPLES_PER_GROUP,
        ridge_alpha: float = 0.05,
        default_threshold: float = 0.5,
        temporal_config: TemporalConfig | None = None,
    ) -> None:
        if min_samples_per_group < 2:
            raise ValueError("min_samples_per_group must be >= 2.")
        self.min_samples_per_group = min_samples_per_group
        self.ridge_alpha = ridge_alpha
        self.default_threshold = default_threshold
        self.regime_classifier = TemporalRegimeClassifier(temporal_config)
        self._global_profile: ConditionedProfile | None = None
        self._regime_profiles: dict[str, ConditionedProfile] = {}
        self._node_type_profiles: dict[str, ConditionedProfile] = {}
        self._hybrid_profiles: dict[tuple[str, str], ConditionedProfile] = {}
        self._fitted = False

    def fit(self, observations: Sequence[ConditionedObservation | Mapping[str, Any]]) -> "_BaseConditionedDetector":
        """Fit global and conditioned profiles strictly from normal training observations."""
        if len(observations) < max(2, self.min_samples_per_group):
            raise ValueError(
                f"Training requires at least {max(2, self.min_samples_per_group)} observations, got {len(observations)}."
            )

        global_rows: list[Mapping[str, Any]] = []
        by_regime: dict[str, list[Mapping[str, Any]]] = {}
        by_node_type: dict[str, list[Mapping[str, Any]]] = {}
        by_hybrid: dict[tuple[str, str], list[Mapping[str, Any]]] = {}

        for item in observations:
            if isinstance(item, ConditionedObservation):
                features = item.features
                node_type = item.node_type.strip().lower() if isinstance(item.node_type, str) and item.node_type.strip() else None
                regime = item.temporal_regime or self.regime_classifier.classify(item.timestamp_utc)
            elif isinstance(item, Mapping):
                features = item
                node_type = None
                regime = None
            else:
                raise TypeError("Observations must be ConditionedObservation or Mapping instances.")

            global_rows.append(features)
            if regime is not None:
                by_regime.setdefault(regime, []).append(features)
            if node_type is not None:
                by_node_type.setdefault(node_type, []).append(features)
            if node_type is not None and regime is not None:
                by_hybrid.setdefault((node_type, regime), []).append(features)

        self._global_profile = _build_profile(
            "global",
            "global",
            global_rows,
            min_samples=max(2, min(self.min_samples_per_group, len(global_rows))),
            ridge_alpha=self.ridge_alpha,
            default_threshold=self.default_threshold,
        )
        if not self._global_profile.supported or self._global_profile.detector is None:
            raise RuntimeError("Global profile failed to initialize.")

        self._regime_profiles = {
            regime: _build_profile(
                "temporal_regime",
                regime,
                rows,
                min_samples=self.min_samples_per_group,
                ridge_alpha=self.ridge_alpha,
                default_threshold=self.default_threshold,
            )
            for regime, rows in sorted(by_regime.items())
        }
        self._node_type_profiles = {
            node_type: _build_profile(
                "node_type",
                node_type,
                rows,
                min_samples=self.min_samples_per_group,
                ridge_alpha=self.ridge_alpha,
                default_threshold=self.default_threshold,
            )
            for node_type, rows in sorted(by_node_type.items())
        }
        self._hybrid_profiles = {
            cell: _build_profile(
                "hybrid",
                f"{cell[0]}|{cell[1]}",
                rows,
                min_samples=self.min_samples_per_group,
                ridge_alpha=self.ridge_alpha,
                default_threshold=self.default_threshold,
            )
            for cell, rows in sorted(by_hybrid.items())
        }
        self._fitted = True
        return self

    def _require_fitted(self) -> ConditionedProfile:
        if not self._fitted or self._global_profile is None or self._global_profile.detector is None:
            raise RuntimeError(f"{self.model_name} must be fitted before calling evaluate().")
        return self._global_profile

    def _normalize_node_type(self, node_type: str | None) -> str | None:
        if isinstance(node_type, str) and node_type.strip():
            return node_type.strip().lower()
        return None

    def _select_profile(
        self,
        *,
        node_type: str | None,
        regime: str | None,
    ) -> tuple[ConditionedProfile, bool, str | None]:
        raise NotImplementedError

    def resolve_context(
        self,
        *,
        node_type: str | None = None,
        timestamp_utc: datetime | str | None = None,
        temporal_regime: str | None = None,
    ) -> dict[str, Any]:
        """Resolve which profile handles the given context and whether fallback occurred."""
        self._require_fitted()
        norm_type = self._normalize_node_type(node_type)
        regime = temporal_regime or self.regime_classifier.classify(timestamp_utc)
        profile, fallback_used, fallback_reason = self._select_profile(
            node_type=norm_type,
            regime=regime,
        )
        return {
            "selected_scope": profile.scope,
            "selected_key": profile.key,
            "sample_count": profile.sample_count,
            "fallback_used": fallback_used,
            "fallback_reason": fallback_reason,
            "requested_node_type": norm_type,
            "requested_regime": regime,
        }

    def evaluate(self, features: Mapping[str, Any], *, threshold: float | None = None) -> DetectionResult:
        """Evaluate using global fallback when no node/time context is supplied."""
        return self.evaluate_with_context(features, threshold=threshold)

    def evaluate_with_context(
        self,
        features: Mapping[str, Any],
        *,
        node_type: str | None = None,
        timestamp_utc: datetime | str | None = None,
        temporal_regime: str | None = None,
        threshold: float | None = None,
    ) -> DetectionResult:
        """Evaluate observable features conditioned on node_type and/or UTC timestamp."""
        self._require_fitted()
        norm_type = self._normalize_node_type(node_type)
        regime = temporal_regime or self.regime_classifier.classify(timestamp_utc)
        profile, _, _ = self._select_profile(node_type=norm_type, regime=regime)
        assert profile.detector is not None
        base_result = profile.detector.evaluate(features, threshold=threshold)
        return DetectionResult(
            anomaly_score=base_result.anomaly_score,
            is_anomaly=base_result.is_anomaly,
            confidence=base_result.confidence,
            threshold=base_result.threshold,
            model_name=self.model_name,
            model_version=self.model_version,
            anomaly_score_definition=base_result.anomaly_score_definition,
            confidence_definition=CONFIDENCE_DEFINITION,
            feature_contributions=base_result.feature_contributions,
        )

    def profile_inventory(self) -> dict[str, Any]:
        """Return non-sensitive summary statistics for all fitted and sparse profiles."""
        global_prof = self._require_fitted()
        return {
            "global": global_prof.summary(),
            "temporal_regimes": {k: v.summary() for k, v in self._regime_profiles.items()},
            "node_types": {k: v.summary() for k, v in self._node_type_profiles.items()},
            "hybrid": {f"{k[0]}|{k[1]}": v.summary() for k, v in self._hybrid_profiles.items()},
        }

    def metadata(self) -> dict[str, Any]:
        global_prof = self._require_fitted()
        return {
            "model_name": self.model_name,
            "model_version": self.model_version,
            "min_samples_per_group": self.min_samples_per_group,
            "ridge_alpha": self.ridge_alpha,
            "default_threshold": self.default_threshold,
            "global_sample_count": global_prof.sample_count,
            "supported_regimes": [k for k, v in self._regime_profiles.items() if v.supported],
            "supported_node_types": [k for k, v in self._node_type_profiles.items() if v.supported],
            "supported_hybrid_cells": [f"{k[0]}|{k[1]}" for k, v in self._hybrid_profiles.items() if v.supported],
            "feature_names": list(FEATURE_NAMES),
            "anomaly_score_definition": RegularizedMahalanobisDetector.score_definition(),
            "confidence_definition": CONFIDENCE_DEFINITION,
        }


class GlobalConditionedDetector(_BaseConditionedDetector):
    """Architecture A: Global unconditioned Mahalanobis baseline."""

    model_name = "GlobalMahalanobis-Baseline"
    model_version = "1.0.0"

    def _select_profile(
        self,
        *,
        node_type: str | None,
        regime: str | None,
    ) -> tuple[ConditionedProfile, bool, str | None]:
        global_prof = self._require_fitted()
        return global_prof, False, None


class TemporalConditionedDetector(_BaseConditionedDetector):
    """Architecture B: UTC temporal-regime conditioned Mahalanobis detector."""

    model_name = "TemporalConditioned-Mahalanobis"
    model_version = "1.0.0"

    def _select_profile(
        self,
        *,
        node_type: str | None,
        regime: str | None,
    ) -> tuple[ConditionedProfile, bool, str | None]:
        global_prof = self._require_fitted()
        if regime is None:
            return global_prof, True, "missing_timestamp"
        prof = self._regime_profiles.get(regime)
        if prof is not None and prof.supported and prof.detector is not None:
            return prof, False, None
        return global_prof, True, f"unsupported_regime:{regime}"


class NodeTypeConditionedDetector(_BaseConditionedDetector):
    """Architecture C: Node-type conditioned Mahalanobis detector."""

    model_name = "NodeTypeConditioned-Mahalanobis"
    model_version = "1.0.0"

    def _select_profile(
        self,
        *,
        node_type: str | None,
        regime: str | None,
    ) -> tuple[ConditionedProfile, bool, str | None]:
        global_prof = self._require_fitted()
        if node_type is None:
            return global_prof, True, "missing_node_type"
        prof = self._node_type_profiles.get(node_type)
        if prof is not None and prof.supported and prof.detector is not None:
            return prof, False, None
        return global_prof, True, f"unsupported_node_type:{node_type}"


class HybridConditionedDetector(_BaseConditionedDetector):
    """Architecture D: Hierarchical (node_type, temporal_regime) -> node_type -> regime -> global."""

    model_name = "HybridConditioned-Mahalanobis"
    model_version = "1.0.0"

    def _select_profile(
        self,
        *,
        node_type: str | None,
        regime: str | None,
    ) -> tuple[ConditionedProfile, bool, str | None]:
        global_prof = self._require_fitted()
        if node_type is not None and regime is not None:
            hybrid_prof = self._hybrid_profiles.get((node_type, regime))
            if hybrid_prof is not None and hybrid_prof.supported and hybrid_prof.detector is not None:
                return hybrid_prof, False, None

        if node_type is not None:
            node_prof = self._node_type_profiles.get(node_type)
            if node_prof is not None and node_prof.supported and node_prof.detector is not None:
                reason = "missing_timestamp" if regime is None else f"sparse_hybrid:{node_type}|{regime}"
                return node_prof, True, reason

        if regime is not None:
            reg_prof = self._regime_profiles.get(regime)
            if reg_prof is not None and reg_prof.supported and reg_prof.detector is not None:
                reason = "missing_node_type" if node_type is None else f"unsupported_node_type:{node_type}"
                return reg_prof, True, reason

        return global_prof, True, f"global_fallback:{node_type}|{regime}"
