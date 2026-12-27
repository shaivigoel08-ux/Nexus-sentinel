"""Lightweight statistical and multivariate anomaly detectors (Phase 4.2A)."""

from __future__ import annotations

import math
from typing import Any, Literal, Mapping

import numpy as np
from scipy import linalg, stats
from sklearn.decomposition import PCA

from app.core.config import settings
from app.ml.detector import (
    CONFIDENCE_DEFINITION,
    BaseAnomalyDetector,
    DetectionResult,
)
from app.ml.features import (
    FEATURE_LABELS,
    FEATURE_NAMES,
    FeatureValidationError,
    features_to_matrix,
    validate_features,
)

MAD_CONSTANT = 0.6745


class RobustMADDetector(BaseAnomalyDetector):
    """Per-feature median + MAD modified Z-score anomaly detector."""

    MODEL_NAME = "RobustMAD-Statistical"
    MODEL_VERSION = "1.0.0"

    def __init__(
        self,
        *,
        threshold: float | None = None,
        aggregation: Literal["max", "rms", "mean"] = "max",
        mad_floor: float = 1e-6,
        z_scale_center: float = 3.5,
        sigmoid_scale: float = 1.0,
        min_samples: int = 10,
    ) -> None:
        if aggregation not in ("max", "rms", "mean"):
            raise ValueError(f"Unsupported aggregation: {aggregation}")
        if mad_floor <= 0.0:
            raise ValueError("mad_floor must be > 0")
        if sigmoid_scale <= 0.0:
            raise ValueError("sigmoid_scale must be > 0")
        if min_samples < 2:
            raise ValueError("min_samples must be >= 2")

        self.threshold = float(threshold if threshold is not None else settings.detection_threshold)
        self.aggregation = aggregation
        self.mad_floor = float(mad_floor)
        self.z_scale_center = float(z_scale_center)
        self.sigmoid_scale = float(sigmoid_scale)
        self.min_samples = int(min_samples)

        self.medians: np.ndarray = np.zeros(len(FEATURE_NAMES), dtype=float)
        self.mads: np.ndarray = np.ones(len(FEATURE_NAMES), dtype=float)
        self.effective_mads: np.ndarray = np.ones(len(FEATURE_NAMES), dtype=float)
        self.training_samples: int = 0
        self._fitted: bool = False

    def fit(self, rows: list[Mapping[str, Any]]) -> "RobustMADDetector":
        matrix = features_to_matrix(rows, fill_missing=False)
        if matrix.shape[0] < self.min_samples:
            raise ValueError(f"At least {self.min_samples} baseline samples are required for training")

        self.medians = np.median(matrix, axis=0)
        self.mads = np.median(np.abs(matrix - self.medians), axis=0)
        self.effective_mads = np.maximum(self.mads, self.mad_floor)
        self.training_samples = int(matrix.shape[0])
        self._fitted = True
        return self

    def _modified_z(self, validated: Mapping[str, float]) -> np.ndarray:
        if not self._fitted:
            raise RuntimeError("RobustMADDetector must be fitted before evaluation")
        vec = np.array([validated[name] for name in FEATURE_NAMES], dtype=float)
        raw_z = MAD_CONSTANT * (vec - self.medians) / self.effective_mads
        return np.clip(raw_z, -50.0, 50.0)

    def raw_score(self, features: Mapping[str, Any]) -> float:
        validated = validate_features(features)
        abs_z = np.abs(self._modified_z(validated))
        if self.aggregation == "max":
            return float(np.max(abs_z))
        if self.aggregation == "rms":
            return float(np.sqrt(np.mean(abs_z * abs_z)))
        return float(np.mean(abs_z))

    def anomaly_score(self, features: Mapping[str, Any]) -> float:
        raw = self.raw_score(features)
        z = (raw - self.z_scale_center) / self.sigmoid_scale
        return float(np.clip(1.0 / (1.0 + math.exp(-np.clip(z, -30.0, 30.0))), 0.0, 1.0))

    def explain(self, features: Mapping[str, Any]) -> dict[str, Any]:
        validated = validate_features(features)
        mod_z = self._modified_z(validated)
        contributions = []
        for idx, name in enumerate(FEATURE_NAMES):
            z_val = float(mod_z[idx])
            contributions.append(
                {
                    "feature": name,
                    "label": FEATURE_LABELS[name],
                    "value": round(validated[name], 3),
                    "z_score": round(z_val, 3),
                    "abs_z_score": round(abs(z_val), 3),
                    "direction": "above_baseline" if z_val > 0 else "below_baseline",
                }
            )
        contributions.sort(key=lambda item: item["abs_z_score"], reverse=True)
        return {"top_features": contributions[:4], "all_features": contributions}

    def evaluate(self, features: Mapping[str, Any], threshold: float | None = None) -> DetectionResult:
        try:
            validated = validate_features(features)
        except FeatureValidationError:
            validated = validate_features(features, fill_missing=True)

        limit = float(threshold if threshold is not None else self.threshold)
        score = self.anomaly_score(validated)
        margin = (score - limit) / 0.25
        confidence = float(np.clip(0.5 + 0.5 * math.tanh(margin), 0.05, 0.99))
        return DetectionResult(
            anomaly_score=round(score, 4),
            is_anomaly=score >= limit,
            confidence=round(confidence, 4),
            threshold=limit,
            model_name=self.MODEL_NAME,
            model_version=self.MODEL_VERSION,
            anomaly_score_definition=self.score_definition(),
            confidence_definition=CONFIDENCE_DEFINITION,
            feature_contributions=self.explain(validated),
        )

    def score_definition(self) -> str:
        return (
            f"Sigmoid((agg(|0.6745*(x - median)/max(MAD, {self.mad_floor})|) - {self.z_scale_center}) / "
            f"{self.sigmoid_scale}) using '{self.aggregation}' aggregation; bounded in [0, 1], not a probability."
        )

    def metadata(self) -> dict[str, Any]:
        return {
            "model_name": self.MODEL_NAME,
            "model_version": self.MODEL_VERSION,
            "algorithm": f"RobustMAD ({self.aggregation})",
            "training_samples": self.training_samples,
            "threshold": self.threshold,
            "features": list(FEATURE_NAMES),
            "mad_floor": self.mad_floor,
            "aggregation": self.aggregation,
            "z_scale_center": self.z_scale_center,
            "sigmoid_scale": self.sigmoid_scale,
            "anomaly_score_definition": self.score_definition(),
            "confidence_definition": CONFIDENCE_DEFINITION,
        }


class RegularizedMahalanobisDetector(BaseAnomalyDetector):
    """Regularized multivariate Mahalanobis distance detector using Cholesky factorization."""

    MODEL_NAME = "RegularizedMahalanobis-Multivariate"
    MODEL_VERSION = "1.0.0"

    def __init__(
        self,
        *,
        threshold: float | None = None,
        regularization: float = 1e-4,
        std_floor: float = 1e-6,
        min_samples: int = 10,
    ) -> None:
        if regularization <= 0.0:
            raise ValueError("regularization must be > 0")
        if std_floor <= 0.0:
            raise ValueError("std_floor must be > 0")
        if min_samples < 2:
            raise ValueError("min_samples must be >= 2")

        self.threshold = float(threshold if threshold is not None else settings.detection_threshold)
        self.regularization = float(regularization)
        self.std_floor = float(std_floor)
        self.min_samples = int(min_samples)

        d = len(FEATURE_NAMES)
        self.means: np.ndarray = np.zeros(d, dtype=float)
        self.stds: np.ndarray = np.ones(d, dtype=float)
        self.cov_reg: np.ndarray = np.eye(d, dtype=float)
        self._cholesky_lower: np.ndarray = np.eye(d, dtype=float)
        self.training_samples: int = 0
        self._fitted: bool = False

    def fit(self, rows: list[Mapping[str, Any]]) -> "RegularizedMahalanobisDetector":
        matrix = features_to_matrix(rows, fill_missing=False)
        if matrix.shape[0] < self.min_samples:
            raise ValueError(f"At least {self.min_samples} baseline samples are required for training")

        self.means = np.mean(matrix, axis=0)
        raw_stds = np.std(matrix, axis=0, ddof=1)
        self.stds = np.maximum(raw_stds, self.std_floor)

        scaled = (matrix - self.means) / self.stds
        cov = np.cov(scaled, rowvar=False, ddof=1)
        cov = 0.5 * (cov + cov.T)
        d = len(FEATURE_NAMES)
        self.cov_reg = cov + self.regularization * np.eye(d, dtype=float)
        self._cholesky_lower = linalg.cholesky(self.cov_reg, lower=True)
        self.training_samples = int(matrix.shape[0])
        self._fitted = True
        return self

    def _standardized(self, validated: Mapping[str, float]) -> np.ndarray:
        if not self._fitted:
            raise RuntimeError("RegularizedMahalanobisDetector must be fitted before evaluation")
        vec = np.array([validated[name] for name in FEATURE_NAMES], dtype=float)
        return (vec - self.means) / self.stds

    def squared_distance(self, features: Mapping[str, Any]) -> float:
        validated = validate_features(features)
        z = self._standardized(validated)
        whitened = linalg.solve_triangular(self._cholesky_lower, z, lower=True)
        return float(np.dot(whitened, whitened))

    def anomaly_score(self, features: Mapping[str, Any]) -> float:
        d2 = max(0.0, self.squared_distance(features))
        score = float(stats.chi2.cdf(d2, df=len(FEATURE_NAMES)))
        return float(np.clip(score, 0.0, 1.0))

    def explain(self, features: Mapping[str, Any]) -> dict[str, Any]:
        """Approximate per-feature decomposition of correlated Mahalanobis distance (not causal)."""
        validated = validate_features(features)
        z = self._standardized(validated)
        inv_cov_z = linalg.cho_solve((self._cholesky_lower, True), z)
        approx_contrib = z * inv_cov_z

        contributions = []
        for idx, name in enumerate(FEATURE_NAMES):
            z_val = float(z[idx])
            c_val = float(approx_contrib[idx])
            contributions.append(
                {
                    "feature": name,
                    "label": FEATURE_LABELS[name],
                    "value": round(validated[name], 3),
                    "z_score": round(z_val, 3),
                    "abs_z_score": round(abs(z_val), 3),
                    "mahalanobis_component": round(c_val, 4),
                    "direction": "above_baseline" if z_val > 0 else "below_baseline",
                }
            )
        contributions.sort(key=lambda item: abs(item["mahalanobis_component"]), reverse=True)
        return {
            "attribution_note": "Approximate precision-weighted decomposition of correlated Mahalanobis distance; not causal.",
            "top_features": contributions[:4],
            "all_features": contributions,
        }

    def evaluate(self, features: Mapping[str, Any], threshold: float | None = None) -> DetectionResult:
        try:
            validated = validate_features(features)
        except FeatureValidationError:
            validated = validate_features(features, fill_missing=True)

        limit = float(threshold if threshold is not None else self.threshold)
        score = self.anomaly_score(validated)
        margin = (score - limit) / 0.25
        confidence = float(np.clip(0.5 + 0.5 * math.tanh(margin), 0.05, 0.99))
        return DetectionResult(
            anomaly_score=round(score, 4),
            is_anomaly=score >= limit,
            confidence=round(confidence, 4),
            threshold=limit,
            model_name=self.MODEL_NAME,
            model_version=self.MODEL_VERSION,
            anomaly_score_definition=self.score_definition(),
            confidence_definition=CONFIDENCE_DEFINITION,
            feature_contributions=self.explain(validated),
        )

    def score_definition(self) -> str:
        return (
            f"Chi2 CDF (df={len(FEATURE_NAMES)}) of squared Mahalanobis distance on standardized features "
            f"with diagonal ridge regularization={self.regularization}; bounded in [0, 1], not a calibrated compromise probability."
        )

    def metadata(self) -> dict[str, Any]:
        return {
            "model_name": self.MODEL_NAME,
            "model_version": self.MODEL_VERSION,
            "algorithm": "RegularizedMahalanobis (Cholesky + Chi2 CDF)",
            "training_samples": self.training_samples,
            "threshold": self.threshold,
            "features": list(FEATURE_NAMES),
            "regularization": self.regularization,
            "std_floor": self.std_floor,
            "anomaly_score_definition": self.score_definition(),
            "confidence_definition": CONFIDENCE_DEFINITION,
        }


class ZScoreDetector(BaseAnomalyDetector):
    """Univariate training-mean/std Z-score statistical reference detector.

    Note: ZScoreDetector evaluates each observable feature independently and does
    not inherently model multivariate feature correlations.
    """

    MODEL_NAME = "ZScore-StatisticalBaseline"
    MODEL_VERSION = "1.0.0"

    def __init__(
        self,
        *,
        threshold: float | None = None,
        aggregation: Literal["max", "rms", "mean"] = "max",
        std_floor: float = 1e-6,
        z_scale_center: float = 3.0,
        sigmoid_scale: float = 1.0,
        min_samples: int = 10,
    ) -> None:
        if aggregation not in ("max", "rms", "mean"):
            raise ValueError(f"Unsupported aggregation: {aggregation}")
        if std_floor <= 0.0:
            raise ValueError("std_floor must be > 0")
        if sigmoid_scale <= 0.0:
            raise ValueError("sigmoid_scale must be > 0")
        if min_samples < 2:
            raise ValueError("min_samples must be >= 2")

        self.threshold = float(threshold if threshold is not None else settings.detection_threshold)
        self.aggregation = aggregation
        self.std_floor = float(std_floor)
        self.z_scale_center = float(z_scale_center)
        self.sigmoid_scale = float(sigmoid_scale)
        self.min_samples = int(min_samples)

        d = len(FEATURE_NAMES)
        self.means: np.ndarray = np.zeros(d, dtype=float)
        self.stds: np.ndarray = np.ones(d, dtype=float)
        self.training_samples: int = 0
        self._fitted: bool = False

    def fit(self, rows: list[Mapping[str, Any]]) -> "ZScoreDetector":
        matrix = features_to_matrix(rows, fill_missing=False)
        if matrix.shape[0] < self.min_samples:
            raise ValueError(f"At least {self.min_samples} baseline samples are required for training")
        self.means = np.mean(matrix, axis=0)
        self.stds = np.maximum(np.std(matrix, axis=0, ddof=1), self.std_floor)
        self.training_samples = int(matrix.shape[0])
        self._fitted = True
        return self

    def _z_scores(self, validated: Mapping[str, float]) -> np.ndarray:
        if not self._fitted:
            raise RuntimeError("ZScoreDetector must be fitted before evaluation")
        vec = np.array([validated[name] for name in FEATURE_NAMES], dtype=float)
        return np.clip((vec - self.means) / self.stds, -50.0, 50.0)

    def raw_score(self, features: Mapping[str, Any]) -> float:
        validated = validate_features(features)
        abs_z = np.abs(self._z_scores(validated))
        if self.aggregation == "max":
            return float(np.max(abs_z))
        if self.aggregation == "rms":
            return float(np.sqrt(np.mean(abs_z * abs_z)))
        return float(np.mean(abs_z))

    def anomaly_score(self, features: Mapping[str, Any]) -> float:
        raw = self.raw_score(features)
        z = (raw - self.z_scale_center) / self.sigmoid_scale
        return float(np.clip(1.0 / (1.0 + math.exp(-np.clip(z, -30.0, 30.0))), 0.0, 1.0))

    def explain(self, features: Mapping[str, Any]) -> dict[str, Any]:
        validated = validate_features(features)
        z_arr = self._z_scores(validated)
        contributions = []
        for idx, name in enumerate(FEATURE_NAMES):
            z_val = float(z_arr[idx])
            contributions.append(
                {
                    "feature": name,
                    "label": FEATURE_LABELS[name],
                    "value": round(validated[name], 3),
                    "z_score": round(z_val, 3),
                    "abs_z_score": round(abs(z_val), 3),
                    "direction": "above_baseline" if z_val > 0 else "below_baseline",
                }
            )
        contributions.sort(key=lambda item: item["abs_z_score"], reverse=True)
        return {
            "attribution_note": "Univariate Z-score baseline; does not model multivariate feature dependencies.",
            "top_features": contributions[:4],
            "all_features": contributions,
        }

    def evaluate(self, features: Mapping[str, Any], threshold: float | None = None) -> DetectionResult:
        try:
            validated = validate_features(features)
        except FeatureValidationError:
            validated = validate_features(features, fill_missing=True)

        limit = float(threshold if threshold is not None else self.threshold)
        score = self.anomaly_score(validated)
        margin = (score - limit) / 0.25
        confidence = float(np.clip(0.5 + 0.5 * math.tanh(margin), 0.05, 0.99))
        return DetectionResult(
            anomaly_score=round(score, 4),
            is_anomaly=score >= limit,
            confidence=round(confidence, 4),
            threshold=limit,
            model_name=self.MODEL_NAME,
            model_version=self.MODEL_VERSION,
            anomaly_score_definition=self.score_definition(),
            confidence_definition=CONFIDENCE_DEFINITION,
            feature_contributions=self.explain(validated),
        )

    def score_definition(self) -> str:
        return (
            f"Sigmoid((agg(|(x - mean)/max(std, {self.std_floor})|) - {self.z_scale_center}) / "
            f"{self.sigmoid_scale}) using '{self.aggregation}' aggregation; univariate baseline bounded in [0, 1], not a probability."
        )

    def metadata(self) -> dict[str, Any]:
        return {
            "model_name": self.MODEL_NAME,
            "model_version": self.MODEL_VERSION,
            "algorithm": f"ZScore ({self.aggregation})",
            "training_samples": self.training_samples,
            "threshold": self.threshold,
            "features": list(FEATURE_NAMES),
            "std_floor": self.std_floor,
            "aggregation": self.aggregation,
            "z_scale_center": self.z_scale_center,
            "sigmoid_scale": self.sigmoid_scale,
            "anomaly_score_definition": self.score_definition(),
            "confidence_definition": CONFIDENCE_DEFINITION,
        }


class PCAReconstructionDetector(BaseAnomalyDetector):
    """Lightweight PCA orthogonal reconstruction-error anomaly detector.

    Default n_components=5 retains a 5-D principal subspace of the 8 observable features,
    leaving a 3-D orthogonal residual subspace to detect correlation-breaking anomalies.
    """

    MODEL_NAME = "PCAReconstruction-Subspace"
    MODEL_VERSION = "1.0.0"

    def __init__(
        self,
        *,
        threshold: float | None = None,
        n_components: int | float = 5,
        std_floor: float = 1e-6,
        random_state: int = 42,
        min_samples: int = 10,
    ) -> None:
        if isinstance(n_components, int) and n_components < 1:
            raise ValueError("integer n_components must be >= 1")
        if isinstance(n_components, float) and not (0.0 < n_components < 1.0):
            raise ValueError("float n_components (explained variance) must be in (0, 1)")
        if std_floor <= 0.0:
            raise ValueError("std_floor must be > 0")
        if min_samples < 2:
            raise ValueError("min_samples must be >= 2")

        self.threshold = float(threshold if threshold is not None else settings.detection_threshold)
        self.n_components = n_components
        self.std_floor = float(std_floor)
        self.random_state = int(random_state)
        self.min_samples = int(min_samples)

        d = len(FEATURE_NAMES)
        self.means: np.ndarray = np.zeros(d, dtype=float)
        self.stds: np.ndarray = np.ones(d, dtype=float)
        self.pca: PCA | None = None
        self.effective_components: int = 0
        self.baseline_median: float = 0.0
        self.baseline_std: float = 1.0
        self.training_samples: int = 0
        self._fitted: bool = False

    def fit(self, rows: list[Mapping[str, Any]]) -> "PCAReconstructionDetector":
        matrix = features_to_matrix(rows, fill_missing=False)
        if matrix.shape[0] < self.min_samples:
            raise ValueError(f"At least {self.min_samples} baseline samples are required for training")

        n_rows, n_cols = matrix.shape
        self.means = np.mean(matrix, axis=0)
        self.stds = np.maximum(np.std(matrix, axis=0, ddof=1), self.std_floor)
        scaled = (matrix - self.means) / self.stds

        if isinstance(self.n_components, int):
            comp: int | float = min(self.n_components, n_rows, n_cols)
            if comp == n_cols and n_cols > 1:
                comp = n_cols - 1  # Keep at least 1 residual dimension when possible
        else:
            comp = self.n_components

        self.pca = PCA(n_components=comp, svd_solver="full", random_state=self.random_state)
        projected = self.pca.fit_transform(scaled)
        reconstructed = self.pca.inverse_transform(projected)
        train_mse = np.mean((scaled - reconstructed) ** 2, axis=1)

        self.effective_components = int(self.pca.n_components_)
        self.baseline_median = float(np.median(train_mse))
        self.baseline_std = float(max(np.std(train_mse), 1e-6))
        self.training_samples = int(n_rows)
        self._fitted = True
        return self

    def _scaled_and_errors(self, validated: Mapping[str, float]) -> tuple[np.ndarray, np.ndarray]:
        if not self._fitted or self.pca is None:
            raise RuntimeError("PCAReconstructionDetector must be fitted before evaluation")
        vec = np.array([[validated[name] for name in FEATURE_NAMES]], dtype=float)
        scaled = (vec - self.means) / self.stds
        reconstructed = self.pca.inverse_transform(self.pca.transform(scaled))
        sq_err = (scaled[0] - reconstructed[0]) ** 2
        return scaled[0], sq_err

    def reconstruction_error(self, features: Mapping[str, Any]) -> float:
        validated = validate_features(features)
        _, sq_err = self._scaled_and_errors(validated)
        return float(np.mean(sq_err))

    def anomaly_score(self, features: Mapping[str, Any]) -> float:
        mse = self.reconstruction_error(features)
        z = (mse - self.baseline_median - 3.0 * self.baseline_std) / self.baseline_std
        return float(np.clip(1.0 / (1.0 + math.exp(-np.clip(z, -30.0, 30.0))), 0.0, 1.0))

    def explain(self, features: Mapping[str, Any]) -> dict[str, Any]:
        validated = validate_features(features)
        scaled, sq_err = self._scaled_and_errors(validated)
        contributions = []
        for idx, name in enumerate(FEATURE_NAMES):
            z_val = float(scaled[idx])
            err_val = float(sq_err[idx])
            contributions.append(
                {
                    "feature": name,
                    "label": FEATURE_LABELS[name],
                    "value": round(validated[name], 3),
                    "z_score": round(z_val, 3),
                    "abs_z_score": round(abs(z_val), 3),
                    "reconstruction_error": round(err_val, 4),
                    "direction": "above_baseline" if z_val > 0 else "below_baseline",
                }
            )
        contributions.sort(key=lambda item: item["reconstruction_error"], reverse=True)
        return {
            "attribution_note": "Per-feature squared PCA orthogonal reconstruction error; not a calibrated probability.",
            "top_features": contributions[:4],
            "all_features": contributions,
        }

    def evaluate(self, features: Mapping[str, Any], threshold: float | None = None) -> DetectionResult:
        try:
            validated = validate_features(features)
        except FeatureValidationError:
            validated = validate_features(features, fill_missing=True)

        limit = float(threshold if threshold is not None else self.threshold)
        score = self.anomaly_score(validated)
        margin = (score - limit) / 0.25
        confidence = float(np.clip(0.5 + 0.5 * math.tanh(margin), 0.05, 0.99))
        return DetectionResult(
            anomaly_score=round(score, 4),
            is_anomaly=score >= limit,
            confidence=round(confidence, 4),
            threshold=limit,
            model_name=self.MODEL_NAME,
            model_version=self.MODEL_VERSION,
            anomaly_score_definition=self.score_definition(),
            confidence_definition=CONFIDENCE_DEFINITION,
            feature_contributions=self.explain(validated),
        )

    def score_definition(self) -> str:
        return (
            f"Sigmoid((MSE_reconstruction - baseline_median - 3*baseline_std) / baseline_std) from "
            f"{self.effective_components}-component PCA on standardized features; bounded in [0, 1], not a probability."
        )

    def metadata(self) -> dict[str, Any]:
        return {
            "model_name": self.MODEL_NAME,
            "model_version": self.MODEL_VERSION,
            "algorithm": f"PCA Reconstruction (n_components={self.effective_components})",
            "training_samples": self.training_samples,
            "threshold": self.threshold,
            "features": list(FEATURE_NAMES),
            "requested_n_components": self.n_components,
            "effective_components": self.effective_components,
            "std_floor": self.std_floor,
            "random_state": self.random_state,
            "baseline_median": round(self.baseline_median, 6),
            "baseline_std": round(self.baseline_std, 6),
            "anomaly_score_definition": self.score_definition(),
            "confidence_definition": CONFIDENCE_DEFINITION,
        }
