"""Stage 4.4A: Score calibration, empirical normal-score risk bands, and calibration evaluation.

Strictly separates:
- Original detector threshold (e.g., 0.35 for frozen IsolationForest-v1.0.0)
- Calibration-derived research operating threshold (5% FPR on calibration normals)
- Post-hoc probability calibration (Platt / Isotonic, fitted on calibration split only)
- Empirical normal-score percentile risk bands (NORMAL, LOW_WATCH, ELEVATED, HIGH, CRITICAL)

Calibrated probabilities are estimates conditional on the synthetic benchmark
distribution, NOT real-world compromise probabilities.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, Sequence

import numpy as np
from sklearn.calibration import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score

from app.ml.benchmark import BENCHMARK_TEMPORAL_CONFIG
from app.ml.comparison import _generate_stratified_normal_records, calibrate_threshold_for_target_fpr
from app.ml.conditioned import (
    GlobalConditionedDetector,
    HybridConditionedDetector,
    NodeTypeConditionedDetector,
    _BaseConditionedDetector,
)
from app.ml.detector import get_detector
from app.ml.phase4_3_research import _load_twin_context, to_conditioned_observations
from app.telemetry_engine.campaigns import CampaignConfig
from app.telemetry_engine.datasets import DatasetConfig, generate_dataset, split_dataset
from app.telemetry_engine.ground_truth import DatasetRecord, extract_ml_feature_dict, verify_no_ml_leakage

PROBABILITY_EPISTEMIC_NOTE = (
    "Calibrated probabilities are estimates conditional on the synthetic benchmark "
    "evaluation distribution and base rate, not real-world compromise probabilities."
)

RISK_BAND_ORDER: tuple[str, ...] = (
    "NORMAL",
    "LOW_WATCH",
    "ELEVATED",
    "HIGH",
    "CRITICAL",
)

DEV_SEEDS_44: tuple[int, ...] = (4600, 4601, 4602)


def build_phase44_dev_dataset(
    *,
    seed: int = 4600,
    normal_count: int = 960,
    anomalies_per_category: int = 36,
    train_ratio: float = 0.45,
    cal_ratio: float = 0.30,
    eval_ratio: float = 0.25,
) -> dict[str, Any]:
    """Build an independent Phase 4.4 development dataset (DS-P44-DEV-{seed}).

    Splits into:
    - train_normal (~45%, normal-only)
    - calibration (~30%, normal + anomalous)
    - dev_eval (~25%, normal + anomalous)
    preserving campaign integrity via campaign_grouped splitting.
    Never creates or touches DS-P44-TEST-4699.
    """
    if normal_count < 48 or normal_count % 2 != 0:
        raise ValueError("normal_count must be an even integer >= 48 for 48h weekday generation.")
    dataset_uid = f"DS-P44-DEV-{seed}"
    nodes, index, connections, node_metadata = _load_twin_context()
    endpoints = [n for n in nodes if n.node_type == "endpoint"]
    servers = [n for n in nodes if n.node_type == "server"]
    databases = [n for n in nodes if n.node_type == "database"]
    ept = endpoints[seed % len(endpoints)]
    srv = servers[seed % len(servers)]
    db_node = databases[seed % len(databases)]

    day1_start = datetime(2026, 2, 2, 0, 0, tzinfo=timezone.utc)  # Monday
    day2_start = datetime(2026, 2, 3, 0, 0, tzinfo=timezone.utc)  # Tuesday
    end_utc = datetime(2026, 2, 4, 0, 0, tzinfo=timezone.utc)

    half_norm = normal_count // 2
    norm_day1 = _generate_stratified_normal_records(
        index,
        dataset_uid=f"{dataset_uid}-D1",
        seed=seed + 1,
        start_utc=day1_start,
        normal_count=half_norm,
    )
    norm_day2 = _generate_stratified_normal_records(
        index,
        dataset_uid=f"{dataset_uid}-D2",
        seed=seed + 2,
        start_utc=day2_start,
        normal_count=half_norm,
    )
    norm_records = norm_day1 + norm_day2

    cfg = DatasetConfig(
        name=f"phase4-4-{dataset_uid.lower()}",
        dataset_uid=dataset_uid,
        seed=seed,
        start_utc=day1_start,
        end_utc=end_utc,
        normal_count=0,
        anomaly_counts={
            "statistical": anomalies_per_category,
            "behavioural": anomalies_per_category,
            "temporal": anomalies_per_category,
            "topology_policy": anomalies_per_category,
        },
        campaign_configs=(
            CampaignConfig(
                "credential_campaign",
                source_node_id=ept.id,
                target_node_id=srv.id,
                seed=seed + 10,
                start_utc=day1_start + timedelta(hours=10),
            ),
            CampaignConfig(
                "lateral_movement_campaign",
                source_node_id=ept.id,
                target_node_id=db_node.id,
                seed=seed + 20,
                start_utc=day1_start + timedelta(hours=15),
            ),
            CampaignConfig(
                "data_exfiltration_campaign",
                source_node_id=srv.id,
                target_node_id=db_node.id,
                seed=seed + 30,
                start_utc=day2_start + timedelta(hours=11),
            ),
            CampaignConfig(
                "multi_stage_apt_campaign",
                source_node_id=ept.id,
                target_node_id=db_node.id,
                seed=seed + 40,
                start_utc=day2_start + timedelta(hours=16),
            ),
        ),
        intensity=1.8,
    )
    anom_ds = generate_dataset(index, cfg, connections=connections, temporal_config=BENCHMARK_TEMPORAL_CONFIG)
    combined = sorted(norm_records + anom_ds.records, key=lambda r: (r.observable.timestamp, r.observable.event_uid))
    verify_no_ml_leakage(combined)

    splits = split_dataset(
        combined,
        train_ratio=train_ratio,
        val_ratio=cal_ratio,
        test_ratio=eval_ratio,
        strategy="campaign_grouped",
    )
    train_normal = [r for r in splits.train if r.ground_truth.synthetic_label == "normal"]
    calibration = list(splits.validation)
    dev_eval = list(splits.test)

    if not train_normal or not calibration or not dev_eval:
        raise RuntimeError("Phase 4.4 split produced an empty partition.")

    return {
        "dataset_uid": dataset_uid,
        "seed": seed,
        "node_metadata": node_metadata,
        "train_normal": train_normal,
        "calibration": calibration,
        "dev_eval": dev_eval,
        "total_records": len(combined),
    }


def score_records(
    records: Sequence[DatasetRecord],
    detector: Any,
    node_metadata: dict[int, dict[str, Any]],
) -> tuple[np.ndarray, np.ndarray, list[str | None]]:
    """Score records using the detector's existing interface without modifying it."""
    scores: list[float] = []
    labels: list[int] = []
    campaigns: list[str | None] = []
    for rec in records:
        features = extract_ml_feature_dict(rec)
        if isinstance(detector, _BaseConditionedDetector):
            meta = node_metadata.get(rec.observable.source_node_id, {})
            res = detector.evaluate_with_context(
                features,
                node_type=meta.get("node_type"),
                timestamp_utc=rec.observable.timestamp,
            )
        else:
            res = detector.evaluate(features)
        scores.append(float(res.anomaly_score))
        labels.append(1 if rec.ground_truth.synthetic_label != "normal" else 0)
        campaigns.append(rec.ground_truth.campaign_uid)
    return np.asarray(scores, dtype=float), np.asarray(labels, dtype=int), campaigns


def _validate_score_array(scores: Sequence[float] | np.ndarray) -> np.ndarray:
    arr = np.asarray(scores, dtype=float)
    if arr.ndim != 1 or arr.size == 0:
        raise ValueError("scores must be a non-empty 1D sequence.")
    if not np.all(np.isfinite(arr)):
        raise ValueError("scores must contain only finite numeric values.")
    return np.clip(arr, 0.0, 1.0)


@dataclass
class CalibrationSummary:
    method: str
    split_name: str
    sample_count: int
    normal_count: int
    anomalous_count: int
    class_prevalence: float
    score_min: float
    score_median: float
    score_p95: float
    score_max: float
    epistemic_note: str = PROBABILITY_EPISTEMIC_NOTE


class BaseScoreCalibrator:
    """Common interface for uncalibrated, Platt, and Isotonic score calibrators."""

    method: str = "base"

    def __init__(self) -> None:
        self._fitted = False
        self.summary: CalibrationSummary | None = None

    def _record_summary(self, scores: np.ndarray, y: np.ndarray, *, split_name: str) -> None:
        n = int(y.size)
        pos = int(np.sum(y == 1))
        neg = int(np.sum(y == 0))
        self.summary = CalibrationSummary(
            method=self.method,
            split_name=split_name,
            sample_count=n,
            normal_count=neg,
            anomalous_count=pos,
            class_prevalence=round(pos / n, 6),
            score_min=round(float(np.min(scores)), 6),
            score_median=round(float(np.median(scores)), 6),
            score_p95=round(float(np.percentile(scores, 95)), 6),
            score_max=round(float(np.max(scores)), 6),
        )

    def fit(
        self,
        scores: Sequence[float] | np.ndarray,
        y_true: Sequence[int] | np.ndarray,
        *,
        split_name: str = "calibration",
    ) -> "BaseScoreCalibrator":
        raise NotImplementedError

    def predict_proba(self, scores: Sequence[float] | np.ndarray) -> np.ndarray:
        raise NotImplementedError

    def to_dict(self) -> dict[str, Any]:
        raise NotImplementedError


class UncalibratedCalibrator(BaseScoreCalibrator):
    """Identity baseline treating clipped raw detector scores as uncalibrated reference."""

    method = "uncalibrated"

    def fit(
        self,
        scores: Sequence[float] | np.ndarray,
        y_true: Sequence[int] | np.ndarray,
        *,
        split_name: str = "calibration",
    ) -> "UncalibratedCalibrator":
        arr = _validate_score_array(scores)
        y = np.asarray(y_true, dtype=int)
        if y.shape != arr.shape:
            raise ValueError("scores and y_true must have identical shapes.")
        if len(set(y.tolist())) < 2:
            raise ValueError("Calibration requires both normal (0) and anomalous (1) classes.")
        self._record_summary(arr, y, split_name=split_name)
        self._fitted = True
        return self

    def predict_proba(self, scores: Sequence[float] | np.ndarray) -> np.ndarray:
        if not self._fitted:
            raise RuntimeError("Calibrator must be fitted before predict_proba().")
        return _validate_score_array(scores)

    def to_dict(self) -> dict[str, Any]:
        if not self._fitted or self.summary is None:
            raise RuntimeError("Calibrator is not fitted.")
        return {"method": self.method, "summary": self.summary.__dict__}

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> "UncalibratedCalibrator":
        obj = cls()
        obj.summary = CalibrationSummary(**payload["summary"])
        obj._fitted = True
        return obj


class PlattCalibrator(BaseScoreCalibrator):
    """Logistic (Platt) probability calibration on logit-transformed detector scores."""

    method = "platt"

    def __init__(self, *, eps: float = 1e-6, c_reg: float = 1.0) -> None:
        super().__init__()
        self.eps = eps
        self.c_reg = c_reg
        self._coef: float = 1.0
        self._intercept: float = 0.0

    def _logit(self, arr: np.ndarray) -> np.ndarray:
        clipped = np.clip(arr, self.eps, 1.0 - self.eps)
        return np.log(clipped / (1.0 - clipped))

    def fit(
        self,
        scores: Sequence[float] | np.ndarray,
        y_true: Sequence[int] | np.ndarray,
        *,
        split_name: str = "calibration",
    ) -> "PlattCalibrator":
        arr = _validate_score_array(scores)
        y = np.asarray(y_true, dtype=int)
        if y.shape != arr.shape:
            raise ValueError("scores and y_true must have identical shapes.")
        if len(set(y.tolist())) < 2:
            raise ValueError("Platt calibration requires both normal (0) and anomalous (1) classes.")

        lr = LogisticRegression(C=self.c_reg, solver="lbfgs", max_iter=1000)
        lr.fit(self._logit(arr).reshape(-1, 1), y)
        coef = float(lr.coef_[0][0])
        intercept = float(lr.intercept_[0])
        if coef < 0.0:
            # Enforce non-decreasing monotonicity with respect to anomaly score
            coef = 0.0
            pos_rate = float(np.clip(np.mean(y), self.eps, 1.0 - self.eps))
            intercept = float(math.log(pos_rate / (1.0 - pos_rate)))
        self._coef = coef
        self._intercept = intercept
        self._record_summary(arr, y, split_name=split_name)
        self._fitted = True
        return self

    def predict_proba(self, scores: Sequence[float] | np.ndarray) -> np.ndarray:
        if not self._fitted:
            raise RuntimeError("PlattCalibrator must be fitted before predict_proba().")
        arr = _validate_score_array(scores)
        logits = np.clip(self._coef * self._logit(arr) + self._intercept, -30.0, 30.0)
        return np.clip(1.0 / (1.0 + np.exp(-logits)), 0.0, 1.0)

    def to_dict(self) -> dict[str, Any]:
        if not self._fitted or self.summary is None:
            raise RuntimeError("PlattCalibrator is not fitted.")
        return {
            "method": self.method,
            "eps": self.eps,
            "c_reg": self.c_reg,
            "coef": self._coef,
            "intercept": self._intercept,
            "summary": self.summary.__dict__,
        }

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> "PlattCalibrator":
        obj = cls(eps=payload["eps"], c_reg=payload["c_reg"])
        obj._coef = float(payload["coef"])
        obj._intercept = float(payload["intercept"])
        obj.summary = CalibrationSummary(**payload["summary"])
        obj._fitted = True
        return obj


class IsotonicCalibrator(BaseScoreCalibrator):
    """Non-parametric monotonic Isotonic Regression score calibrator."""

    method = "isotonic"

    def __init__(self) -> None:
        super().__init__()
        self._iso = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip")

    def fit(
        self,
        scores: Sequence[float] | np.ndarray,
        y_true: Sequence[int] | np.ndarray,
        *,
        split_name: str = "calibration",
    ) -> "IsotonicCalibrator":
        arr = _validate_score_array(scores)
        y = np.asarray(y_true, dtype=int)
        if y.shape != arr.shape:
            raise ValueError("scores and y_true must have identical shapes.")
        if len(set(y.tolist())) < 2:
            raise ValueError("Isotonic calibration requires both normal (0) and anomalous (1) classes.")

        self._iso = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip")
        self._iso.fit(arr, y)
        self._record_summary(arr, y, split_name=split_name)
        self._fitted = True
        return self

    def predict_proba(self, scores: Sequence[float] | np.ndarray) -> np.ndarray:
        if not self._fitted:
            raise RuntimeError("IsotonicCalibrator must be fitted before predict_proba().")
        arr = _validate_score_array(scores)
        return np.clip(np.asarray(self._iso.predict(arr), dtype=float), 0.0, 1.0)

    def to_dict(self) -> dict[str, Any]:
        if not self._fitted or self.summary is None:
            raise RuntimeError("IsotonicCalibrator is not fitted.")
        return {
            "method": self.method,
            "x_thresholds": [float(v) for v in self._iso.X_thresholds_],
            "y_thresholds": [float(v) for v in self._iso.y_thresholds_],
            "summary": self.summary.__dict__,
        }

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> "IsotonicCalibrator":
        obj = cls()
        x_th = np.asarray(payload["x_thresholds"], dtype=float)
        y_th = np.asarray(payload["y_thresholds"], dtype=float)
        obj._iso.fit(x_th, y_th)
        obj.summary = CalibrationSummary(**payload["summary"])
        obj._fitted = True
        return obj


class EmpiricalRiskBandMapper:
    """Separate empirical normal-score percentile risk-band mapper (not a probability)."""

    def __init__(self, *, min_normal_samples: int = 20) -> None:
        if min_normal_samples < 5:
            raise ValueError("min_normal_samples must be >= 5.")
        self.min_normal_samples = min_normal_samples
        self.p90: float = 0.0
        self.p95: float = 0.0
        self.p99: float = 0.0
        self.p995: float = 0.0
        self.normal_sample_count: int = 0
        self._fitted = False

    def fit(self, calibration_normal_scores: Sequence[float] | np.ndarray) -> "EmpiricalRiskBandMapper":
        arr = _validate_score_array(calibration_normal_scores)
        if arr.size < self.min_normal_samples:
            raise ValueError(
                f"Risk-band mapping requires at least {self.min_normal_samples} calibration-normal scores, got {arr.size}."
            )
        self.p90 = float(np.percentile(arr, 90.0))
        self.p95 = float(np.percentile(arr, 95.0))
        self.p99 = float(np.percentile(arr, 99.0))
        self.p995 = float(np.percentile(arr, 99.5))
        self.normal_sample_count = int(arr.size)
        self._fitted = True
        return self

    def classify_detailed(self, score: float | None) -> dict[str, Any]:
        """Classify a single score into one of the five empirical risk bands."""
        if not self._fitted:
            raise RuntimeError("EmpiricalRiskBandMapper must be fitted before classify().")
        if score is None or not isinstance(score, (int, float)) or not math.isfinite(float(score)):
            return {
                "risk_band": "UNKNOWN",
                "score": None,
                "out_of_range": True,
                "reason": "missing_or_non_finite_score",
            }
        raw = float(score)
        out_of_range = raw < 0.0 or raw > 1.0
        val = min(1.0, max(0.0, raw))
        # Highest-band-first >= comparison resolves tied percentile boundaries deterministically
        if val >= self.p995:
            band = "CRITICAL"
        elif val >= self.p99:
            band = "HIGH"
        elif val >= self.p95:
            band = "ELEVATED"
        elif val >= self.p90:
            band = "LOW_WATCH"
        else:
            band = "NORMAL"
        return {
            "risk_band": band,
            "score": round(val, 6),
            "out_of_range": out_of_range,
            "reason": None,
        }

    def classify(self, score: float | None) -> str:
        return self.classify_detailed(score)["risk_band"]

    def to_dict(self) -> dict[str, Any]:
        if not self._fitted:
            raise RuntimeError("EmpiricalRiskBandMapper is not fitted.")
        return {
            "min_normal_samples": self.min_normal_samples,
            "normal_sample_count": self.normal_sample_count,
            "p90": round(self.p90, 6),
            "p95": round(self.p95, 6),
            "p99": round(self.p99, 6),
            "p995": round(self.p995, 6),
            "note": "Empirical normal-score percentiles only; not calibrated probabilities.",
        }

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> "EmpiricalRiskBandMapper":
        obj = cls(min_normal_samples=int(payload["min_normal_samples"]))
        obj.normal_sample_count = int(payload["normal_sample_count"])
        obj.p90 = float(payload["p90"])
        obj.p95 = float(payload["p95"])
        obj.p99 = float(payload["p99"])
        obj.p995 = float(payload["p995"])
        obj._fitted = True
        return obj


def evaluate_calibration(
    y_true: Sequence[int] | np.ndarray,
    probs: Sequence[float] | np.ndarray,
    *,
    n_bins: int = 10,
) -> dict[str, Any]:
    """Compute Brier score, ECE (10 bins), reliability diagram bins, ROC-AUC, and PR-AUC."""
    y = np.asarray(y_true, dtype=int)
    if y.size == 0:
        return {
            "sample_count": 0,
            "normal_count": 0,
            "anomalous_count": 0,
            "class_prevalence": None,
            "brier_score": None,
            "ece": None,
            "roc_auc": None,
            "pr_auc": None,
            "reliability_bins": [],
        }

    p = _validate_score_array(probs)
    if p.shape != y.shape:
        raise ValueError("y_true and probs must have identical shapes.")

    n = int(y.size)
    pos = int(np.sum(y == 1))
    neg = int(np.sum(y == 0))
    brier = round(float(brier_score_loss(y, p)), 6)

    roc_auc: float | None = None
    pr_auc: float | None = None
    if len(set(y.tolist())) == 2:
        roc_auc = round(float(roc_auc_score(y, p)), 6)
        pr_auc = round(float(average_precision_score(y, p)), 6)

    edges = np.linspace(0.0, 1.0, n_bins + 1)
    bins: list[dict[str, Any]] = []
    ece_acc = 0.0
    for idx in range(n_bins):
        lo = float(edges[idx])
        hi = float(edges[idx + 1])
        if idx == n_bins - 1:
            mask = (p >= lo) & (p <= hi)
        else:
            mask = (p >= lo) & (p < hi)
        cnt = int(np.sum(mask))
        bin_pos = int(np.sum(y[mask] == 1)) if cnt > 0 else 0
        bin_neg = cnt - bin_pos
        mean_pred = round(float(np.mean(p[mask])), 6) if cnt > 0 else None
        obs_rate = round(bin_pos / cnt, 6) if cnt > 0 else None
        if cnt > 0 and mean_pred is not None and obs_rate is not None:
            ece_acc += (cnt / n) * abs(obs_rate - mean_pred)
        bins.append(
            {
                "bin_index": idx,
                "bin_lower": round(lo, 2),
                "bin_upper": round(hi, 2),
                "count": cnt,
                "normal_count": bin_neg,
                "anomalous_count": bin_pos,
                "mean_predicted_prob": mean_pred,
                "observed_positive_rate": obs_rate,
            }
        )

    return {
        "sample_count": n,
        "normal_count": neg,
        "anomalous_count": pos,
        "class_prevalence": round(pos / n, 6),
        "brier_score": brier,
        "ece": round(ece_acc, 6),
        "roc_auc": roc_auc,
        "pr_auc": pr_auc,
        "reliability_bins": bins,
    }


def campaign_grouped_bootstrap_ci(
    y_true: Sequence[int] | np.ndarray,
    probs: Sequence[float] | np.ndarray,
    campaign_uids: Sequence[str | None],
    *,
    n_replicates: int = 500,
    seed: int = 44,
) -> dict[str, Any]:
    """Estimate 95% CIs via campaign-grouped cluster bootstrap.

    Resamples intact campaign clusters plus independent non-campaign singletons.
    Explicitly reports cluster count and low-cluster-count limitations.
    """
    y = np.asarray(y_true, dtype=int)
    p = _validate_score_array(probs)
    if len(campaign_uids) != y.size:
        raise ValueError("campaign_uids length must match y_true.")

    clusters: dict[str, list[int]] = {}
    for idx, cid in enumerate(campaign_uids):
        key = f"C:{cid}" if cid else f"S:{idx}"
        clusters.setdefault(key, []).append(idx)

    cluster_keys = sorted(clusters.keys())
    campaign_cluster_count = sum(1 for k in cluster_keys if k.startswith("C:"))
    rng = np.random.default_rng(seed)

    brier_vals: list[float] = []
    ece_vals: list[float] = []
    roc_vals: list[float] = []

    k_len = len(cluster_keys)
    edges = np.linspace(0.0, 1.0, 11)
    for _ in range(n_replicates):
        sampled = rng.integers(0, k_len, size=k_len)
        idxs: list[int] = []
        for s_idx in sampled:
            idxs.extend(clusters[cluster_keys[int(s_idx)]])
        yb = y[idxs]
        pb = p[idxs]
        n_b = yb.size
        if n_b == 0:
            continue
        brier_vals.append(float(np.mean((pb - yb) ** 2)))
        bin_idx = np.clip(np.searchsorted(edges[1:-1], pb, side="right"), 0, 9)
        counts = np.bincount(bin_idx, minlength=10)
        sum_p = np.bincount(bin_idx, weights=pb, minlength=10)
        sum_y = np.bincount(bin_idx, weights=yb, minlength=10)
        nonzero = counts > 0
        ece_val = float(np.sum(np.abs(sum_y[nonzero] - sum_p[nonzero])) / n_b)
        ece_vals.append(ece_val)
        if np.any(yb == 1) and np.any(yb == 0):
            roc_vals.append(float(roc_auc_score(yb, pb)))

    def _ci(vals: list[float]) -> list[float] | None:
        if len(vals) < 10:
            return None
        return [round(float(np.percentile(vals, 2.5)), 6), round(float(np.percentile(vals, 97.5)), 6)]

    return {
        "n_replicates": n_replicates,
        "total_sampling_units": k_len,
        "campaign_cluster_count": campaign_cluster_count,
        "brier_ci_95": _ci(brier_vals),
        "ece_ci_95": _ci(ece_vals),
        "roc_auc_ci_95": _ci(roc_vals),
        "limitation_note": (
            f"Only {campaign_cluster_count} independent campaign cluster(s) present; "
            "cluster-bootstrap intervals may underestimate uncertainty for campaign-level correlations."
        ),
    }


def run_stage44a_calibration_study(
    *,
    seeds: Sequence[int] = DEV_SEEDS_44,
    target_fpr: float = 0.05,
) -> dict[str, Any]:
    """Run Stage 4.4A calibration & risk-band evaluation on DS-P44-DEV-4600..4602."""
    results_by_seed: dict[str, Any] = {}
    for seed in seeds:
        ds = build_phase44_dev_dataset(seed=seed)
        train_obs = to_conditioned_observations(ds["train_normal"], ds["node_metadata"])
        models: dict[str, Any] = {
            "IsolationForest-v1.0.0": get_detector(),
            "GlobalMahalanobis": GlobalConditionedDetector(min_samples_per_group=25).fit(train_obs),
            "NodeTypeConditionedDetector": NodeTypeConditionedDetector(min_samples_per_group=25).fit(train_obs),
            "HybridConditionedDetector": HybridConditionedDetector(min_samples_per_group=25).fit(train_obs),
        }

        seed_out: dict[str, Any] = {
            "dataset_uid": ds["dataset_uid"],
            "splits": {
                "train_normal": len(ds["train_normal"]),
                "calibration": len(ds["calibration"]),
                "dev_eval": len(ds["dev_eval"]),
            },
            "models": {},
        }
        for model_name, det in models.items():
            cal_scores, cal_y, cal_cids = score_records(ds["calibration"], det, ds["node_metadata"])
            eval_scores, eval_y, eval_cids = score_records(ds["dev_eval"], det, ds["node_metadata"])

            cal_norm_scores = cal_scores[cal_y == 0]
            risk_mapper = EmpiricalRiskBandMapper(min_normal_samples=20).fit(cal_norm_scores)
            research_th = calibrate_threshold_for_target_fpr(cal_scores.tolist(), cal_y.tolist(), target_fpr)
            orig_th = float(getattr(det, "threshold", getattr(det, "default_threshold", 0.5)))

            cal_methods = {
                "uncalibrated": UncalibratedCalibrator().fit(cal_scores, cal_y, split_name="calibration"),
                "platt": PlattCalibrator().fit(cal_scores, cal_y, split_name="calibration"),
                "isotonic": IsotonicCalibrator().fit(cal_scores, cal_y, split_name="calibration"),
            }
            method_eval: dict[str, Any] = {}
            for cname, calibrator in cal_methods.items():
                cal_probs = calibrator.predict_proba(cal_scores)
                eval_probs = calibrator.predict_proba(eval_scores)
                cal_metrics = evaluate_calibration(cal_y, cal_probs)
                eval_metrics = evaluate_calibration(eval_y, eval_probs)
                boot_ci = campaign_grouped_bootstrap_ci(eval_y, eval_probs, eval_cids, n_replicates=500, seed=seed)
                method_eval[cname] = {
                    "calibration_metrics": cal_metrics,
                    "dev_eval_metrics": eval_metrics,
                    "overfitting_diagnostics": {
                        "ece_delta_eval_minus_cal": round(float(eval_metrics["ece"] - cal_metrics["ece"]), 6),
                        "brier_delta_eval_minus_cal": round(float(eval_metrics["brier_score"] - cal_metrics["brier_score"]), 6),
                    },
                    "dev_eval_bootstrap_ci": boot_ci,
                }

            seed_out["models"][model_name] = {
                "original_detector_threshold": round(orig_th, 6),
                "calibration_research_threshold": research_th,
                "risk_band_boundaries": risk_mapper.to_dict(),
                "calibrators": method_eval,
            }
        results_by_seed[ds["dataset_uid"]] = seed_out

    return {
        "stage": "4.4A",
        "epistemic_note": PROBABILITY_EPISTEMIC_NOTE,
        "target_fpr": target_fpr,
        "seeds": list(seeds),
        "datasets": results_by_seed,
    }
