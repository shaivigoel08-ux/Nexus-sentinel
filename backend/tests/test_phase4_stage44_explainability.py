"""Stage 4.4B tests: feature attribution, conditional perturbation, stability & faithfulness."""

from __future__ import annotations

import json
from datetime import datetime, timezone

import numpy as np
import pytest

from app.ml.baselines import RegularizedMahalanobisDetector
from app.ml.calibration import build_phase44_dev_dataset
from app.ml.conditioned import (
    GlobalConditionedDetector,
    HybridConditionedDetector,
    NodeTypeConditionedDetector,
)
from app.ml.detector import get_detector
from app.ml.explainability import (
    IsolationForestPerturbationExplainer,
    MahalanobisExplainer,
    evaluate_explanation_faithfulness,
    evaluate_explanation_stability,
)
from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES
from app.ml.phase4_3_research import to_conditioned_observations
from app.telemetry_engine.ground_truth import extract_ml_feature_dict


def _correlated_training_rows(n: int = 80) -> list[dict[str, float]]:
    rng = np.random.default_rng(123)
    rows: list[dict[str, float]] = []
    for _ in range(n):
        base = float(rng.normal(0.0, 1.0))
        rows.append(
            {
                "traffic_bytes": max(100.0, 2000.0 + 400.0 * base + float(rng.normal(0.0, 20.0))),
                "connection_frequency": max(1.0, 20.0 + 4.0 * base + float(rng.normal(0.0, 0.2))),
                "failed_connections": max(0.0, 1.0 + float(rng.normal(0.0, 0.3))),
                "auth_failures": max(0.0, 0.5 + float(rng.normal(0.0, 0.2))),
                "cpu_utilization": float(np.clip(35.0 + 5.0 * float(rng.normal(0.0, 1.0)), 1.0, 99.0)),
                "memory_utilization": float(np.clip(50.0 + 4.0 * float(rng.normal(0.0, 1.0)), 1.0, 99.0)),
                "packet_loss_pct": max(0.0, 0.2 + float(rng.normal(0.0, 0.05))),
                "bytes_out_ratio": float(np.clip(0.4 + 0.05 * float(rng.normal(0.0, 1.0)), 0.01, 0.99)),
            }
        )
    return rows


def test_mahalanobis_exact_decomposition_signed_and_conditional_residuals() -> None:
    rows = _correlated_training_rows(80)
    det = RegularizedMahalanobisDetector(regularization=0.01, min_samples=10).fit(rows)
    explainer = MahalanobisExplainer()

    # Break correlation: traffic_bytes high (+3 std), connection_frequency slightly low (-0.5 std)
    probe = dict(rows[0])
    probe["traffic_bytes"] = 3500.0
    probe["connection_frequency"] = 18.0

    exp = explainer.explain(det, probe)
    assert exp.reconstruction_check is not None
    assert exp.reconstruction_check["abs_error"] < 1e-8
    assert exp.explanation_method == "precision_weighted_and_conditional_residual"
    assert "not establish causal root cause" in exp.non_causality_disclaimer.lower()

    # Signed contributions preserve both positive and negative values
    vals = list(exp.signed_contributions.values())
    assert any(v > 0 for v in vals)
    assert any(v < 0 for v in vals)
    assert "traffic_bytes" in exp.direct_anomaly_drivers

    # Serialization roundtrip
    serialized = json.dumps(exp.to_dict())
    assert "traffic_bytes" in serialized

    # Co-moving correlated pair: both traffic_bytes and connection_frequency rise together
    comoving = dict(rows[0])
    comoving["traffic_bytes"] = 3200.0
    comoving["connection_frequency"] = 32.0
    exp_comov = explainer.explain(det, comoving)
    assert abs(exp_comov.marginal_z_scores["traffic_bytes"]) >= 2.0
    assert abs(exp_comov.conditional_residuals["traffic_bytes"]) < abs(exp_comov.marginal_z_scores["traffic_bytes"])


def test_isolation_forest_ridge_conditional_and_median_perturbation() -> None:
    rows = _correlated_training_rows(80)
    iso = get_detector()
    pert_exp = IsolationForestPerturbationExplainer(ridge_alpha=1.0, min_samples=25).fit(rows)

    probe = dict(rows[0])
    probe["auth_failures"] = 25.0
    probe["traffic_bytes"] = 40000.0

    cond_pred = pert_exp.predict_conditional_feature(probe, 0)
    lo, hi = FEATURE_BOUNDS[FEATURE_NAMES[0]]
    assert lo <= cond_pred <= hi

    exp_cond = pert_exp.explain(iso, probe, mode="conditional")
    exp_med = pert_exp.explain(iso, probe, mode="median")
    assert exp_cond.explanation_method == "conditional_ridge_perturbation_approximation"
    assert exp_med.explanation_method == "median_perturbation_approximation"
    assert exp_cond.model_name == "IsolationForest-SyntheticBaseline"
    assert exp_cond.anomaly_score == exp_med.anomaly_score
    # Deterministic reproducibility
    exp_cond_2 = pert_exp.explain(iso, probe, mode="conditional")
    assert exp_cond.signed_contributions == exp_cond_2.signed_contributions

    # Batched vs unbatched equivalence check against detector.anomaly_score()
    base_score = iso.evaluate(probe).anomaly_score
    for idx, name in enumerate(FEATURE_NAMES):
        pert = dict(probe)
        pert[name] = pert_exp.predict_conditional_feature(probe, idx)
        expected_delta = round(float(base_score - iso.anomaly_score(pert)), 6)
        assert abs(exp_cond.signed_contributions[name] - expected_delta) <= 1e-6


def test_missing_and_non_finite_features_handled_safely() -> None:
    rows = _correlated_training_rows(50)
    det = RegularizedMahalanobisDetector(min_samples=10).fit(rows)
    explainer = MahalanobisExplainer()
    bad = {"traffic_bytes": float("nan"), "cpu_utilization": float("inf")}
    exp = explainer.explain(det, bad)
    assert np.isfinite(exp.anomaly_score)
    assert all(np.isfinite(v) for v in exp.signed_contributions.values())


def test_all_four_models_stability_and_faithfulness_on_dev_split() -> None:
    ds = build_phase44_dev_dataset(seed=4600, normal_count=240, anomalies_per_category=8)
    train_obs = to_conditioned_observations(ds["train_normal"], ds["node_metadata"])
    train_rows = [extract_ml_feature_dict(r) for r in ds["train_normal"]]

    iso = get_detector()
    g_det = GlobalConditionedDetector(min_samples_per_group=10).fit(train_obs)
    n_det = NodeTypeConditionedDetector(min_samples_per_group=10).fit(train_obs)
    h_det = HybridConditionedDetector(min_samples_per_group=10).fit(train_obs)

    mahal_exp = MahalanobisExplainer()
    if_exp = IsolationForestPerturbationExplainer(min_samples=25).fit(train_rows)

    sample_obs = []
    for rec in ds["dev_eval"][:12]:
        meta = ds["node_metadata"].get(rec.observable.source_node_id, {})
        sample_obs.append(
            {
                "features": extract_ml_feature_dict(rec),
                "node_type": meta.get("node_type"),
                "timestamp_utc": rec.observable.timestamp,
            }
        )

    for cond_det in (g_det, n_det, h_det):
        ex = mahal_exp.explain(
            cond_det,
            sample_obs[0]["features"],
            node_type=sample_obs[0]["node_type"],
            timestamp_utc=sample_obs[0]["timestamp_utc"],
        )
        assert ex.reconstruction_check is not None
        assert ex.reconstruction_check["abs_error"] < 1e-8

    ex_if = if_exp.explain(iso, sample_obs[0]["features"], mode="conditional")
    assert len(ex_if.top_features) == 4

    train_stds = np.std([[r[n] for n in FEATURE_NAMES] for r in train_rows], axis=0)
    stab = evaluate_explanation_stability(
        lambda o: mahal_exp.explain(n_det, o["features"], node_type=o["node_type"], timestamp_utc=o["timestamp_utc"]),
        sample_obs[:5],
        train_stds=train_stds,
        perturbation_levels=(0.02, 0.05),
        n_perturbations=5,
    )
    assert "eps_2pct" in stab and "eps_5pct" in stab
    assert 0.0 <= stab["eps_2pct"]["top3_jaccard_mean"] <= 1.0

    train_medians = {n: float(np.median([r[n] for r in train_rows])) for n in FEATURE_NAMES}
    anom_obs = [
        {
            "features": extract_ml_feature_dict(r),
            "node_type": ds["node_metadata"].get(r.observable.source_node_id, {}).get("node_type"),
            "timestamp_utc": r.observable.timestamp,
        }
        for r in ds["dev_eval"]
        if r.ground_truth.synthetic_label != "normal"
    ][:8]
    faith = evaluate_explanation_faithfulness(
        lambda o: mahal_exp.explain(n_det, o["features"], node_type=o["node_type"], timestamp_utc=o["timestamp_utc"]),
        lambda o: n_det.evaluate_with_context(o["features"], node_type=o["node_type"], timestamp_utc=o["timestamp_utc"]).anomaly_score,
        anom_obs,
        baseline_values=train_medians,
    )
    assert faith["top3_score_drop_mean"] >= faith["rand3_score_drop_mean"] - 1e-6
