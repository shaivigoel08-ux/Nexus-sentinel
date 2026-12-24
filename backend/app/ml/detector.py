"""Explainable Isolation Forest anomaly detector with persisted artifacts.

Anomaly score definition: a bounded monotonic transform of Isolation Forest's
``-score_samples`` output relative to the normal training baseline. It is a
deviation index in [0, 1], NOT a calibrated probability of compromise.
Confidence definition: threshold-margin confidence derived from the distance of
the anomaly score above the configured decision threshold, NOT a calibrated
probability and NOT statistical confidence in an incident verdict.
"""

from __future__ import annotations

import json
import math
from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Protocol

import joblib
import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler

from app.core.config import settings
from app.ml.dataset import build_dataset
from app.ml.features import FEATURE_LABELS, FEATURE_NAMES, FeatureValidationError, features_to_matrix, validate_features

MODEL_VERSION = "1.0.0"
MODEL_NAME = "IsolationForest-SyntheticBaseline"
CONFIDENCE_DEFINITION = (
    "Threshold-margin confidence = 0.5 + 0.5*tanh((anomaly_score - threshold)/0.25), "
    "clamped to [0.05, 0.99]. Measures separation from the decision boundary; "
    "it is not a calibrated probability of compromise."
)
ANOMALY_SCORE_DEFINITION = (
    "Bounded monotonic transform sigmoid((raw_iso_score - baseline_median - 3*baseline_std)/baseline_std) "
    "of Isolation Forest -score_samples; a deviation index in [0, 1], not a probability."
)


@dataclass
class DetectionResult:
    anomaly_score: float
    is_anomaly: bool
    confidence: float
    threshold: float
    model_name: str
    model_version: str
    anomaly_score_definition: str
    confidence_definition: str
    feature_contributions: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class DetectorProtocol(Protocol):
    def evaluate(self, features: Mapping[str, Any]) -> DetectionResult: ...
    def metadata(self) -> dict[str, Any]: ...


class BaseAnomalyDetector(ABC):
    @abstractmethod
    def fit(self, rows: list[Mapping[str, Any]]) -> "BaseAnomalyDetector": ...

    @abstractmethod
    def evaluate(self, features: Mapping[str, Any], threshold: float | None = None) -> DetectionResult: ...

    @abstractmethod
    def metadata(self) -> dict[str, Any]: ...


class IsolationForestDetector(BaseAnomalyDetector):
    def __init__(
        self,
        n_estimators: int = 250,
        max_samples: int = 512,
        random_state: int = 42,
        threshold: float | None = None,
    ) -> None:
        self.n_estimators = n_estimators
        self.max_samples = max_samples
        self.random_state = random_state
        self.threshold = float(threshold if threshold is not None else settings.detection_threshold)
        self.scaler = StandardScaler()
        self.model = IsolationForest(
            n_estimators=n_estimators,
            max_samples=max_samples,
            contamination="auto",
            random_state=random_state,
            n_jobs=1,
        )
        self.baseline_median: float = 0.5
        self.baseline_std: float = 0.05
        self.feature_means: dict[str, float] = {}
        self.feature_stds: dict[str, float] = {}
        self.trained_at: str = ""
        self.training_samples: int = 0
        self.seed: int = random_state

    def fit(self, rows: list[Mapping[str, Any]]) -> "IsolationForestDetector":
        matrix = features_to_matrix(rows)
        if matrix.shape[0] < 50:
            raise ValueError("At least 50 normal baseline samples are required for training")
        scaled = self.scaler.fit_transform(matrix)
        self.model.fit(scaled)

        raw_scores = -self.model.score_samples(scaled)
        self.baseline_median = float(np.median(raw_scores))
        self.baseline_std = float(max(np.std(raw_scores), 1e-4))

        means = self.scaler.mean_
        stds = np.where(self.scaler.scale_ > 0, self.scaler.scale_, 1.0)
        self.feature_means = {name: float(means[i]) for i, name in enumerate(FEATURE_NAMES)}
        self.feature_stds = {name: float(stds[i]) for i, name in enumerate(FEATURE_NAMES)}
        self.trained_at = datetime.now(timezone.utc).isoformat()
        self.training_samples = int(matrix.shape[0])
        return self

    def raw_anomaly_score(self, features: Mapping[str, Any]) -> float:
        validated = validate_features(features)
        vector = np.array([[validated[name] for name in FEATURE_NAMES]], dtype=float)
        scaled = self.scaler.transform(vector)
        return float(-self.model.score_samples(scaled)[0])

    def anomaly_score(self, features: Mapping[str, Any]) -> float:
        raw = self.raw_anomaly_score(features)
        z = (raw - self.baseline_median - 3.0 * self.baseline_std) / self.baseline_std
        return float(np.clip(1.0 / (1.0 + math.exp(-np.clip(z, -30.0, 30.0))), 0.0, 1.0))

    def explain(self, features: Mapping[str, Any]) -> dict[str, Any]:
        validated = validate_features(features)
        contributions = []
        for name in FEATURE_NAMES:
            z = (validated[name] - self.feature_means[name]) / max(self.feature_stds[name], 1e-6)
            contributions.append(
                {
                    "feature": name,
                    "label": FEATURE_LABELS[name],
                    "value": round(validated[name], 3),
                    "z_score": round(float(z), 3),
                    "abs_z_score": round(abs(float(z)), 3),
                    "direction": "above_baseline" if z > 0 else "below_baseline",
                }
            )
        contributions.sort(key=lambda item: item["abs_z_score"], reverse=True)
        return {"top_features": contributions[:4], "all_features": contributions}

    def evaluate(self, features: Mapping[str, Any], threshold: float | None = None) -> DetectionResult:
        try:
            validated = validate_features(features)
        except FeatureValidationError:
            # Missing or invalid telemetry fields are handled by fill_missing during ingestion.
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
            model_name=MODEL_NAME,
            model_version=MODEL_VERSION,
            anomaly_score_definition=ANOMALY_SCORE_DEFINITION,
            confidence_definition=CONFIDENCE_DEFINITION,
            feature_contributions=self.explain(validated),
        )

    def metadata(self) -> dict[str, Any]:
        return {
            "model_name": MODEL_NAME,
            "model_version": MODEL_VERSION,
            "algorithm": "IsolationForest + StandardScaler",
            "trained_at": self.trained_at,
            "training_samples": self.training_samples,
            "seed": self.seed,
            "n_estimators": self.n_estimators,
            "threshold": self.threshold,
            "features": list(FEATURE_NAMES),
            "baseline_median": round(self.baseline_median, 6),
            "baseline_std": round(self.baseline_std, 6),
            "anomaly_score_definition": ANOMALY_SCORE_DEFINITION,
            "confidence_definition": CONFIDENCE_DEFINITION,
        }

    def save(self, directory: Path | None = None) -> Path:
        target_dir = directory or settings.artifact_path
        target_dir.mkdir(parents=True, exist_ok=True)
        model_file = target_dir / "isolation_forest.joblib"
        payload = {
            "scaler": self.scaler,
            "model": self.model,
            "baseline_median": self.baseline_median,
            "baseline_std": self.baseline_std,
            "feature_means": self.feature_means,
            "feature_stds": self.feature_stds,
            "trained_at": self.trained_at,
            "training_samples": self.training_samples,
            "seed": self.seed,
            "n_estimators": self.n_estimators,
            "max_samples": self.max_samples,
            "threshold": self.threshold,
            "version": MODEL_VERSION,
            "features": list(FEATURE_NAMES),
        }
        joblib.dump(payload, model_file)
        (target_dir / "metadata.json").write_text(
            json.dumps(self.metadata(), indent=2), encoding="utf-8"
        )
        return model_file

    @classmethod
    def load(cls, directory: Path | None = None) -> "IsolationForestDetector":
        target_dir = directory or settings.artifact_path
        model_file = target_dir / "isolation_forest.joblib"
        if not model_file.exists():
            raise FileNotFoundError(f"Model artifact not found: {model_file}")
        payload = joblib.load(model_file)
        if payload.get("version") != MODEL_VERSION or tuple(payload.get("features", ())) != FEATURE_NAMES:
            raise ValueError("Persisted model artifact is incompatible with current feature schema")
        detector = cls(
            n_estimators=payload["n_estimators"],
            max_samples=payload["max_samples"],
            random_state=payload["seed"],
            threshold=settings.detection_threshold,
        )
        detector.scaler = payload["scaler"]
        detector.model = payload["model"]
        detector.baseline_median = payload["baseline_median"]
        detector.baseline_std = payload["baseline_std"]
        detector.feature_means = payload["feature_means"]
        detector.feature_stds = payload["feature_stds"]
        detector.trained_at = payload["trained_at"]
        detector.training_samples = payload["training_samples"]
        return detector


_detector: BaseAnomalyDetector | None = None


def get_detector() -> BaseAnomalyDetector:
    """Load persisted model once; train deterministically on first launch only."""
    global _detector
    if _detector is None:
        try:
            _detector = IsolationForestDetector.load()
        except Exception:
            train_rows, _ = build_dataset()
            _detector = IsolationForestDetector().fit([sample.features for sample in train_rows])
            _detector.save()
    return _detector


def reset_detector() -> BaseAnomalyDetector:
    global _detector
    train_rows, _ = build_dataset()
    _detector = IsolationForestDetector().fit([sample.features for sample in train_rows])
    _detector.save()
    return _detector
