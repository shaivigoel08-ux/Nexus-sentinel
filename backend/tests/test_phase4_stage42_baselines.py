"""Phase 4.2A unit and compatibility tests for RobustMADDetector and RegularizedMahalanobisDetector."""

from __future__ import annotations

import hashlib
import math
from pathlib import Path

import numpy as np
import pytest

from app.ml.baselines import RegularizedMahalanobisDetector, RobustMADDetector
from app.ml.dataset import build_dataset, generate_event_features
from app.ml.detector import BaseAnomalyDetector, DetectionResult, get_detector
from app.ml.evaluation import evaluate_detector_on_dataset
from app.ml.features import FEATURE_NAMES, FeatureValidationError
from app.telemetry_engine.datasets import DatasetConfig, generate_dataset
from app.telemetry_engine.normal import TopologyTrafficIndex
from tests.test_phase3_stage32_normal_traffic import _build_sample_topology


def _normal_rows(count: int = 80, seed: int = 42) -> list[dict[str, float]]:
    rng = np.random.default_rng(seed)
    return [generate_event_features("normal", "server", rng) for _ in range(count)]


@pytest.mark.parametrize("detector_cls", [RobustMADDetector, RegularizedMahalanobisDetector])
def test_detectors_fit_evaluate_bounds_and_determinism(detector_cls):
    rows = _normal_rows(120, seed=42)
    d1 = detector_cls().fit(rows)
    d2 = detector_cls().fit(rows)
    assert isinstance(d1, BaseAnomalyDetector)
    assert d1.threshold == 0.35

    meta = d1.metadata()
    assert meta["training_samples"] == 120
    assert meta["features"] == list(FEATURE_NAMES)
    assert "model_name" in meta and "model_version" in meta and "anomaly_score_definition" in meta

    norm_sample = generate_event_features("normal", "server", np.random.default_rng(7))
    anom_sample = generate_event_features("credential_storm", "server", np.random.default_rng(8))

    r_norm_1 = d1.evaluate(norm_sample)
    r_norm_2 = d2.evaluate(norm_sample)
    r_anom = d1.evaluate(anom_sample)

    assert isinstance(r_norm_1, DetectionResult)
    assert r_norm_1.anomaly_score == r_norm_2.anomaly_score
    assert 0.0 <= r_norm_1.anomaly_score <= 1.0
    assert 0.0 <= r_anom.anomaly_score <= 1.0
    assert r_anom.anomaly_score > r_norm_1.anomaly_score

    # Threshold changes affect is_anomaly classification correctly
    r_low = d1.evaluate(norm_sample, threshold=0.0)
    r_high = d1.evaluate(anom_sample, threshold=1.01)
    assert r_low.is_anomaly is True
    assert r_high.is_anomaly is False

    # Feature contributions are present and finite
    for contrib_list in (r_anom.feature_contributions["top_features"], r_anom.feature_contributions["all_features"]):
        assert len(contrib_list) > 0
        for item in contrib_list:
            assert math.isfinite(item["z_score"])
            assert math.isfinite(item["value"])


@pytest.mark.parametrize("detector_cls", [RobustMADDetector, RegularizedMahalanobisDetector])
def test_missing_malformed_small_and_degenerate_inputs(detector_cls):
    # Empty / undersized training data rejected clearly
    with pytest.raises(ValueError):
        detector_cls().fit([])
    with pytest.raises(ValueError):
        detector_cls(min_samples=10).fit(_normal_rows(5))

    # Malformed training row rejected
    bad_rows = _normal_rows(12)
    bad_rows[0] = {"traffic_bytes": 100.0}  # missing other 7 features
    with pytest.raises(FeatureValidationError):
        detector_cls().fit(bad_rows)

    # Zero-MAD / zero-variance / collinear (singular) covariance handled safely
    constant_rows = [
        {name: 10.0 if name != "bytes_out_ratio" else 0.5 for name in FEATURE_NAMES}
        for _ in range(20)
    ]
    det_const = detector_cls().fit(constant_rows)
    res_same = det_const.evaluate(constant_rows[0])
    res_diff = det_const.evaluate({name: 50.0 if name != "bytes_out_ratio" else 0.9 for name in FEATURE_NAMES})
    assert math.isfinite(res_same.anomaly_score) and 0.0 <= res_same.anomaly_score <= 1.0
    assert math.isfinite(res_diff.anomaly_score) and 0.0 <= res_diff.anomaly_score <= 1.0
    assert res_diff.anomaly_score >= res_same.anomaly_score

    # Missing inference fields handled safely via fill_missing fallback
    res_partial = det_const.evaluate({"traffic_bytes": 1000.0})
    assert 0.0 <= res_partial.anomaly_score <= 1.0


@pytest.mark.parametrize("detector_cls", [RobustMADDetector, RegularizedMahalanobisDetector])
def test_ground_truth_fields_ignored_during_fit_and_evaluation_compatible(detector_cls):
    base_rows = _normal_rows(60, seed=101)
    polluted_rows = [
        {
            **row,
            "synthetic_label": "anomalous",
            "campaign_uid": "CMP-LEAK-TEST",
            "campaign_stage": "exfiltration",
            "ground_truth_category": "evil",
            "is_policy_violation": True,
        }
        for row in base_rows
    ]
    d_clean = detector_cls().fit(base_rows)
    d_polluted = detector_cls().fit(polluted_rows)
    probe = generate_event_features("exfiltration_surge", "server", np.random.default_rng(55))
    assert d_clean.evaluate(probe).anomaly_score == d_polluted.evaluate(probe).anomaly_score

    # Compatible with Phase 4.1 evaluate_detector_on_dataset()
    nodes, conns = _build_sample_topology()
    index = TopologyTrafficIndex(nodes, conns)
    ds = generate_dataset(
        index,
        DatasetConfig(name="compat-42a", seed=19, normal_count=20, anomaly_counts={"statistical": 6}),
        connections=conns,
    )
    report = evaluate_detector_on_dataset(ds.records, detector=d_clean)
    assert report["total_records"] == 26
    assert report["roc_auc"] is not None
    assert report["pr_auc"] is not None


def test_existing_isolation_forest_artifacts_untouched():
    det = get_detector()
    assert det.threshold == 0.35
    art_dir = Path(__file__).resolve().parents[1] / "app" / "ml" / "artifacts"
    assert (art_dir / "isolation_forest.joblib").exists()
    assert (art_dir / "metadata.json").exists()
    # Ensure evaluate() on baselines does not alter v1.0.0 artifact hashes
    h_job_1 = hashlib.sha256((art_dir / "isolation_forest.joblib").read_bytes()).hexdigest()
    h_meta_1 = hashlib.sha256((art_dir / "metadata.json").read_bytes()).hexdigest()

    train_rows, _ = build_dataset(normal_train=100, normal_eval=20, anomalies_per_category=5)
    RobustMADDetector().fit([s.features for s in train_rows])
    RegularizedMahalanobisDetector().fit([s.features for s in train_rows])

    assert hashlib.sha256((art_dir / "isolation_forest.joblib").read_bytes()).hexdigest() == h_job_1
    assert hashlib.sha256((art_dir / "metadata.json").read_bytes()).hexdigest() == h_meta_1


@pytest.mark.parametrize("detector_cls", [RobustMADDetector, RegularizedMahalanobisDetector])
@pytest.mark.parametrize("bad_val", [float("nan"), float("inf"), float("-inf")])
def test_non_finite_inputs_fit_rejected_and_inference_fallback(detector_cls, bad_val):
    good_rows = _normal_rows(20, seed=42)
    bad_rows = [dict(r) for r in good_rows]
    bad_rows[0]["traffic_bytes"] = bad_val
    with pytest.raises(FeatureValidationError):
        detector_cls().fit(bad_rows)

    det = detector_cls().fit(good_rows)
    probe = dict(good_rows[0])
    probe["cpu_utilization"] = bad_val
    res = det.evaluate(probe)
    assert math.isfinite(res.anomaly_score) and 0.0 <= res.anomaly_score <= 1.0
    assert math.isfinite(res.confidence) and 0.05 <= res.confidence <= 0.99


@pytest.mark.parametrize("agg", ["max", "rms", "mean"])
def test_robust_mad_aggregation_modes(agg):
    rows = _normal_rows(50, seed=7)
    det = RobustMADDetector(aggregation=agg).fit(rows)
    meta = det.metadata()
    assert meta["aggregation"] == agg
    assert agg in meta["algorithm"]
    assert f"'{agg}'" in meta["anomaly_score_definition"]

    probe = generate_event_features("network_flood", "server", np.random.default_rng(11))
    res = det.evaluate(probe)
    assert math.isfinite(res.anomaly_score) and 0.0 <= res.anomaly_score <= 1.0


@pytest.mark.parametrize("detector_cls", [RobustMADDetector, RegularizedMahalanobisDetector])
def test_repeated_fit_resets_learned_state(detector_cls):
    low_rows = [{name: 10.0 if name != "bytes_out_ratio" else 0.1 for name in FEATURE_NAMES} for _ in range(25)]
    high_rows = [{name: 90.0 if name != "bytes_out_ratio" else 0.9 for name in FEATURE_NAMES} for _ in range(25)]

    det = detector_cls().fit(low_rows)
    probe_high = dict(high_rows[0])
    score_before = det.evaluate(probe_high).anomaly_score

    det.fit(high_rows)
    assert det.training_samples == 25
    score_after = det.evaluate(probe_high).anomaly_score
    assert score_after < score_before


def test_mahalanobis_correlated_contributions_sum_and_sign():
    rng = np.random.default_rng(1234)
    rows = []
    for _ in range(120):
        base = float(rng.normal(50.0, 10.0))
        rows.append(
            {
                "traffic_bytes": max(1.0, base * 1000.0 + float(rng.normal(0.0, 50.0))),
                "connection_frequency": max(1.0, base * 0.8 + float(rng.normal(0.0, 1.0))),
                "failed_connections": max(0.0, base * 0.05 + float(rng.normal(0.0, 0.2))),
                "auth_failures": max(0.0, base * 0.02 + float(rng.normal(0.0, 0.1))),
                "cpu_utilization": float(np.clip(base + float(rng.normal(0.0, 1.5)), 0.0, 100.0)),
                "memory_utilization": float(np.clip(base * 0.9 + float(rng.normal(0.0, 1.5)), 0.0, 100.0)),
                "packet_loss_pct": float(np.clip(0.5 + float(rng.normal(0.0, 0.1)), 0.0, 100.0)),
                "bytes_out_ratio": float(np.clip(0.3 + float(rng.normal(0.0, 0.03)), 0.0, 1.0)),
            }
        )
    det = RegularizedMahalanobisDetector().fit(rows)
    # Break correlation on one feature so precision-weighted decomposition can have negative terms
    obs = dict(rows[0])
    obs["traffic_bytes"] = 250_000.0
    obs["connection_frequency"] = 5.0

    res = det.evaluate(obs)
    d2 = det.squared_distance(obs)
    comps = [item["mahalanobis_component"] for item in res.feature_contributions["all_features"]]
    assert all(math.isfinite(c) for c in comps)
    # Rounded to 4 decimals per component (8 components -> <= 5e-4 total rounding error)
    assert sum(comps) == pytest.approx(d2, abs=5e-4)
    assert "not causal" in res.feature_contributions["attribution_note"].lower()
