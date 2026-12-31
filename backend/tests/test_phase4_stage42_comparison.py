"""Phase 4.2 tests: ZScore, PCA, validation-only calibration, drift, profiling, and full comparison."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

import numpy as np
import pytest

from app.ml.baselines import PCAReconstructionDetector, ZScoreDetector
from app.ml.comparison import (
    build_dev_train_val_splits,
    calibrate_threshold_for_target_fpr,
    compute_feature_drift,
    run_phase4_2_experiments,
    write_phase4_2_report,
)
from app.ml.dataset import generate_event_features
from app.ml.detector import BaseAnomalyDetector, DetectionResult, get_detector
from app.ml.features import FEATURE_NAMES, FeatureValidationError


def _normal_rows(count: int = 80, seed: int = 42) -> list[dict[str, float]]:
    rng = np.random.default_rng(seed)
    return [generate_event_features("normal", "server", rng) for _ in range(count)]


@pytest.mark.parametrize("detector_cls", [ZScoreDetector, PCAReconstructionDetector])
def test_zscore_and_pca_contracts_bounds_and_determinism(detector_cls):
    rows = _normal_rows(120, seed=42)
    d1 = detector_cls().fit(rows)
    d2 = detector_cls().fit(rows)
    assert isinstance(d1, BaseAnomalyDetector)
    assert d1.threshold == 0.35

    meta = d1.metadata()
    assert meta["training_samples"] == 120
    assert meta["features"] == list(FEATURE_NAMES)
    assert "not a probability" in meta["anomaly_score_definition"].lower()

    norm = generate_event_features("normal", "server", np.random.default_rng(7))
    anom = generate_event_features("exfiltration_surge", "server", np.random.default_rng(8))
    r1 = d1.evaluate(norm)
    r2 = d2.evaluate(norm)
    ra = d1.evaluate(anom)
    assert isinstance(r1, DetectionResult)
    assert r1.anomaly_score == r2.anomaly_score
    assert 0.0 <= r1.anomaly_score <= 1.0 and 0.0 <= ra.anomaly_score <= 1.0
    assert ra.anomaly_score > r1.anomaly_score

    assert d1.evaluate(norm, threshold=0.0).is_anomaly is True
    assert d1.evaluate(anom, threshold=1.01).is_anomaly is False

    for item in ra.feature_contributions["all_features"]:
        assert math.isfinite(item["z_score"])
        assert math.isfinite(item["value"])


@pytest.mark.parametrize("detector_cls", [ZScoreDetector, PCAReconstructionDetector])
@pytest.mark.parametrize("bad_val", [float("nan"), float("inf"), float("-inf")])
def test_zscore_and_pca_non_finite_and_edge_cases(detector_cls, bad_val):
    good = _normal_rows(20, seed=11)
    bad = [dict(r) for r in good]
    bad[0]["traffic_bytes"] = bad_val
    with pytest.raises(FeatureValidationError):
        detector_cls().fit(bad)

    with pytest.raises(ValueError):
        detector_cls().fit([])
    with pytest.raises(ValueError):
        detector_cls(min_samples=10).fit(_normal_rows(5))

    det = detector_cls().fit(good)
    probe = dict(good[0])
    probe["cpu_utilization"] = bad_val
    res = det.evaluate(probe)
    assert math.isfinite(res.anomaly_score) and 0.0 <= res.anomaly_score <= 1.0

    # Constant features + repeated fit reset
    const_low = [{name: 10.0 if name != "bytes_out_ratio" else 0.1 for name in FEATURE_NAMES} for _ in range(25)]
    const_high = [{name: 90.0 if name != "bytes_out_ratio" else 0.9 for name in FEATURE_NAMES} for _ in range(25)]
    d_rep = detector_cls().fit(const_low)
    s_before = d_rep.evaluate(const_high[0]).anomaly_score
    d_rep.fit(const_high)
    s_after = d_rep.evaluate(const_high[0]).anomaly_score
    assert s_after <= s_before


@pytest.mark.parametrize("agg", ["max", "rms", "mean"])
def test_zscore_aggregations(agg):
    det = ZScoreDetector(aggregation=agg).fit(_normal_rows(40, seed=5))
    assert det.metadata()["aggregation"] == agg
    res = det.evaluate(generate_event_features("network_flood", "server", np.random.default_rng(9)))
    assert 0.0 <= res.anomaly_score <= 1.0


def test_calibration_ties_insufficient_support_and_drift():
    # Empty normal validation set -> unavailable
    cal_empty = calibrate_threshold_for_target_fpr([0.5, 0.8], [1, 1], 0.05)
    assert cal_empty["threshold"] is None and cal_empty["statistically_reliable"] is False
    assert cal_empty["feasible"] is False

    # Small normal validation set (n=20) -> 1% and 5% target FPRs flagged statistically_reliable=False
    cal_small = calibrate_threshold_for_target_fpr(
        [0.05 * i for i in range(20)] + [0.9],
        [0] * 20 + [1],
        0.01,
    )
    assert cal_small["statistically_reliable"] is False
    assert cal_small["confidence_level"] == 0.95
    assert cal_small["fpr_ci_95"][0] <= cal_small["achieved_val_fpr"] <= cal_small["fpr_ci_95"][1]

    # Ties handled cleanly without exceeding target_fpr, with zero-FP Wilson CI
    cal_ties = calibrate_threshold_for_target_fpr(
        [0.1] * 90 + [0.4] * 10 + [0.9] * 10,
        [0] * 100 + [1] * 10,
        0.05,
    )
    assert cal_ties["achieved_val_fpr"] <= 0.05
    assert cal_ties["statistically_reliable"] is True
    assert cal_ties["fpr_ci_95"][1] > 0.0

    # No-alert sentinel (>1.0) when all normal scores saturate at 1.0
    cal_sentinel = calibrate_threshold_for_target_fpr([1.0] * 120 + [1.0] * 10, [0] * 120 + [1] * 10, 0.05)
    assert cal_sentinel["is_no_alert_sentinel"] is True
    assert cal_sentinel["feasible"] is False
    assert cal_sentinel["statistically_reliable"] is False

    # Observable drift: zero drift on identical distribution, positive PSI on shifted traffic
    ref = _normal_rows(80, seed=1)
    same_drift = compute_feature_drift(ref, ref)
    assert same_drift["max_psi"] < 0.05

    shifted = [{**r, "traffic_bytes": r["traffic_bytes"] * 3.0} for r in ref]
    high_drift = compute_feature_drift(ref, shifted)
    assert high_drift["max_psi"] > 0.2
    assert "traffic_bytes" in high_drift["drifted_features"]


def test_dev_splits_full_experiment_and_artifact_immutability(tmp_path):
    dev = build_dev_train_val_splits(seed=4200)
    assert all(r.ground_truth.synthetic_label == "normal" for r in dev["train_normal"])
    assert len(dev["validation"]) > 0

    art_dir = Path(__file__).resolve().parents[1] / "app" / "ml" / "artifacts"
    h_job = hashlib.sha256((art_dir / "isolation_forest.joblib").read_bytes()).hexdigest()
    h_meta = hashlib.sha256((art_dir / "metadata.json").read_bytes()).hexdigest()

    results = run_phase4_2_experiments(dev_seed=4200, bench_seed=4242)
    assert set(results["test_calibrated_5pct"].keys()) == {
        "IsolationForest-v1.0.0",
        "RobustMAD",
        "RegularizedMahalanobis",
        "PCAReconstruction",
        "ZScore",
    }
    for name in results["test_calibrated_5pct"]:
        prof = results["resource_profiles"][name]
        assert prof["median_inference_ms"] > 0.0
        assert prof["serialized_size_bytes"] > 0
        assert prof["inference_peak_traced_kb"] >= 0.0
        if name == "IsolationForest-v1.0.0":
            assert prof["train_time_ms"] is None and prof["fit_peak_traced_kb"] is None
        else:
            assert prof["fit_peak_traced_kb"] is not None and prof["retained_model_traced_kb"] is not None
        for case_res in results["malformed_telemetry"].values():
            assert case_res[name]["finite"] is True
            assert case_res[name]["in_bounds"] is True

    # Verify DS-BENCH-4242 never enters multi-seed stability or distribution shift
    for name, stab in results["multi_seed_stability"].items():
        assert stab["eval_dataset_uids"] == ["DS-DEV-4200:eval", "DS-DEV-4201:eval", "DS-DEV-4202:eval"]
        assert "DS-BENCH-4242" not in stab["eval_dataset_uids"]
    for sinfo in results["distribution_shifts"].values():
        assert sinfo["source_dataset_uid"] == "DS-SHIFT-4300"

    # Verify 1% target FPR at n_norm=228 is NOT falsely marked statistically_reliable
    for name in results["test_calibrated_5pct"]:
        assert results["calibrations"][name]["1pct"]["statistically_reliable"] is False

    out_json, out_md = write_phase4_2_report(
        results,
        json_path=tmp_path / "p42.json",
        md_path=tmp_path / "p42.md",
    )
    assert out_json.exists() and out_md.exists()
    reloaded = json.loads(out_json.read_text(encoding="utf-8"))
    assert reloaded["datasets"]["test_uid"] == "DS-BENCH-4242"

    # Frozen v1.0.0 artifacts and threshold untouched
    assert get_detector().threshold == 0.35
    assert hashlib.sha256((art_dir / "isolation_forest.joblib").read_bytes()).hexdigest() == h_job
    assert hashlib.sha256((art_dir / "metadata.json").read_bytes()).hexdigest() == h_meta
