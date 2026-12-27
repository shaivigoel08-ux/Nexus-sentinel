"""Stage 4.4A tests: score calibration, empirical risk bands, and split isolation."""

from __future__ import annotations

import numpy as np
import pytest

from app.ml.calibration import (
    EmpiricalRiskBandMapper,
    IsotonicCalibrator,
    PlattCalibrator,
    UncalibratedCalibrator,
    build_phase44_dev_dataset,
    campaign_grouped_bootstrap_ci,
    evaluate_calibration,
    score_records,
)
from app.ml.conditioned import (
    GlobalConditionedDetector,
    HybridConditionedDetector,
    NodeTypeConditionedDetector,
)
from app.ml.detector import get_detector
from app.ml.phase4_3_research import to_conditioned_observations


def test_phase44_split_isolation_and_campaign_integrity() -> None:
    ds = build_phase44_dev_dataset(seed=4600, normal_count=240, anomalies_per_category=8)
    assert ds["dataset_uid"] == "DS-P44-DEV-4600"

    train_uids = {r.observable.event_uid for r in ds["train_normal"]}
    cal_uids = {r.observable.event_uid for r in ds["calibration"]}
    eval_uids = {r.observable.event_uid for r in ds["dev_eval"]}

    assert train_uids.isdisjoint(cal_uids)
    assert train_uids.isdisjoint(eval_uids)
    assert cal_uids.isdisjoint(eval_uids)
    assert all(r.ground_truth.synthetic_label == "normal" for r in ds["train_normal"])

    cal_labels = {r.ground_truth.synthetic_label != "normal" for r in ds["calibration"]}
    assert cal_labels == {False, True}

    train_cids = {r.ground_truth.campaign_uid for r in ds["train_normal"] if r.ground_truth.campaign_uid}
    cal_cids = {r.ground_truth.campaign_uid for r in ds["calibration"] if r.ground_truth.campaign_uid}
    eval_cids = {r.ground_truth.campaign_uid for r in ds["dev_eval"] if r.ground_truth.campaign_uid}
    assert train_cids.isdisjoint(cal_cids)
    assert train_cids.isdisjoint(eval_cids)
    assert cal_cids.isdisjoint(eval_cids)


def test_calibrators_require_both_classes_and_preserve_monotonicity() -> None:
    single_class_scores = [0.1, 0.2, 0.3, 0.4]
    for cls in (UncalibratedCalibrator, PlattCalibrator, IsotonicCalibrator):
        with pytest.raises(ValueError, match="both"):
            cls().fit(single_class_scores, [0, 0, 0, 0])
        with pytest.raises(ValueError, match="both"):
            cls().fit(single_class_scores, [1, 1, 1, 1])

    scores = np.linspace(0.05, 0.98, 40)
    labels = np.array([0] * 24 + [1] * 16)
    grid = np.linspace(0.0, 1.0, 50)

    for cls in (UncalibratedCalibrator, PlattCalibrator, IsotonicCalibrator):
        cal = cls().fit(scores, labels, split_name="calibration")
        probs = cal.predict_proba(grid)
        assert probs.shape == grid.shape
        assert np.all((probs >= 0.0) & (probs <= 1.0))
        assert np.all(np.diff(probs) >= -1e-12)
        assert cal.summary is not None
        assert cal.summary.sample_count == 40
        assert cal.summary.normal_count == 24
        assert cal.summary.anomalous_count == 16
        assert "synthetic" in cal.summary.epistemic_note.lower()


def test_calibrator_and_risk_mapper_serialization_roundtrip() -> None:
    scores = np.linspace(0.05, 0.95, 30)
    labels = np.array([0] * 20 + [1] * 10)
    probe = np.array([0.1, 0.35, 0.7, 0.99])

    for cls in (UncalibratedCalibrator, PlattCalibrator, IsotonicCalibrator):
        cal = cls().fit(scores, labels)
        restored = cls.from_dict(cal.to_dict())
        np.testing.assert_allclose(cal.predict_proba(probe), restored.predict_proba(probe), atol=1e-9)

    mapper = EmpiricalRiskBandMapper(min_normal_samples=20).fit(scores[:20])
    restored_mapper = EmpiricalRiskBandMapper.from_dict(mapper.to_dict())
    for val in (-0.1, 0.0, 0.5, 0.95, 1.2, None, float("nan")):
        assert mapper.classify(val) == restored_mapper.classify(val)


def test_risk_band_boundaries_ties_and_edge_cases() -> None:
    with pytest.raises(ValueError):
        EmpiricalRiskBandMapper(min_normal_samples=20).fit([0.1, 0.2, 0.3])

    # Tied normal scores at 0.5
    tied_normals = [0.1] * 18 + [0.5] * 2 + [0.5] * 2
    mapper = EmpiricalRiskBandMapper(min_normal_samples=20).fit(tied_normals)
    assert mapper.classify(0.05) == "NORMAL"
    assert mapper.classify(0.5) == "CRITICAL"

    # Distinct percentiles
    distinct_normals = np.linspace(0.0, 0.99, 200)
    m2 = EmpiricalRiskBandMapper(min_normal_samples=20).fit(distinct_normals)
    assert m2.classify(0.10) == "NORMAL"
    assert m2.classify(m2.p90) == "LOW_WATCH"
    assert m2.classify(m2.p95) == "ELEVATED"
    assert m2.classify(m2.p99) == "HIGH"
    assert m2.classify(m2.p995) == "CRITICAL"
    assert m2.classify(None) == "UNKNOWN"
    assert m2.classify(float("nan")) == "UNKNOWN"
    assert m2.classify(float("inf")) == "UNKNOWN"
    assert m2.classify_detailed(-0.2)["out_of_range"] is True
    assert m2.classify_detailed(1.5)["out_of_range"] is True


def test_evaluate_calibration_empty_and_single_class_inputs() -> None:
    empty_res = evaluate_calibration([], [])
    assert empty_res["sample_count"] == 0
    assert empty_res["brier_score"] is None
    assert empty_res["ece"] is None
    assert empty_res["roc_auc"] is None
    assert empty_res["pr_auc"] is None

    single_res = evaluate_calibration([0, 0, 0, 0], [0.1, 0.2, 0.3, 0.4])
    assert single_res["sample_count"] == 4
    assert single_res["brier_score"] is not None
    assert single_res["ece"] is not None
    assert single_res["roc_auc"] is None
    assert single_res["pr_auc"] is None
    assert len(single_res["reliability_bins"]) == 10
    assert sum(b["count"] for b in single_res["reliability_bins"]) == 4


def test_four_approved_models_compatibility_and_reproducibility() -> None:
    ds1 = build_phase44_dev_dataset(seed=4600, normal_count=240, anomalies_per_category=8)
    ds2 = build_phase44_dev_dataset(seed=4600, normal_count=240, anomalies_per_category=8)
    assert [r.observable.event_uid for r in ds1["calibration"]] == [r.observable.event_uid for r in ds2["calibration"]]

    train_obs = to_conditioned_observations(ds1["train_normal"], ds1["node_metadata"])
    models = {
        "IsolationForest-v1.0.0": get_detector(),
        "GlobalMahalanobis": GlobalConditionedDetector(min_samples_per_group=10).fit(train_obs),
        "NodeTypeConditionedDetector": NodeTypeConditionedDetector(min_samples_per_group=10).fit(train_obs),
        "HybridConditionedDetector": HybridConditionedDetector(min_samples_per_group=10).fit(train_obs),
    }

    for name, det in models.items():
        cal_scores, cal_y, _ = score_records(ds1["calibration"], det, ds1["node_metadata"])
        eval_scores, eval_y, eval_cids = score_records(ds1["dev_eval"], det, ds1["node_metadata"])
        platt = PlattCalibrator().fit(cal_scores, cal_y)
        iso = IsotonicCalibrator().fit(cal_scores, cal_y)
        eval_probs = platt.predict_proba(eval_scores)
        ev = evaluate_calibration(eval_y, eval_probs)
        boot = campaign_grouped_bootstrap_ci(eval_y, eval_probs, eval_cids, n_replicates=50, seed=44)
        assert ev["roc_auc"] is not None, f"{name} missing ROC-AUC"
        assert iso.predict_proba(eval_scores).shape == eval_scores.shape
        assert "campaign_cluster_count" in boot

    assert models["IsolationForest-v1.0.0"].threshold == pytest.approx(0.35)
