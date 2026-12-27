"""Stage 4.4C tests: integrated FP/FN analysis, calibration/explanation integration, and report generation."""

from __future__ import annotations

import json

import numpy as np
import pytest

from app.ml.calibration import (
    EmpiricalRiskBandMapper,
    IsotonicCalibrator,
    PlattCalibrator,
    UncalibratedCalibrator,
    build_phase44_dev_dataset,
    score_records,
)
from app.ml.conditioned import NodeTypeConditionedDetector
from app.ml.detector import get_detector
from app.ml.explainability import IsolationForestPerturbationExplainer, MahalanobisExplainer
from app.ml.phase4_3_research import to_conditioned_observations
from app.ml.phase4_4_research import (
    analyze_false_positives_and_negatives,
    build_phase44_held_out_test_dataset,
    render_phase44_report,
)
from app.telemetry_engine.ground_truth import extract_ml_feature_dict


def test_held_out_dataset_isolation_and_reproducibility() -> None:
    ho1 = build_phase44_held_out_test_dataset(seed=4699, normal_count=96, anomalies_per_category=2)
    ho2 = build_phase44_held_out_test_dataset(seed=4699, normal_count=96, anomalies_per_category=2)
    assert ho1["dataset_uid"] == "DS-P44-TEST-4699"
    assert [r.observable.event_uid for r in ho1["records"]] == [r.observable.event_uid for r in ho2["records"]]
    assert all(r.ground_truth.dataset_uid.startswith("DS-P44-TEST-4699") for r in ho1["records"])


def test_fp_fn_analysis_missing_metadata_and_single_class_subsets() -> None:
    ds = build_phase44_dev_dataset(seed=4600, normal_count=240, anomalies_per_category=8)
    train_obs = to_conditioned_observations(ds["train_normal"], ds["node_metadata"])
    det = NodeTypeConditionedDetector(min_samples_per_group=10).fit(train_obs)
    explainer = MahalanobisExplainer()

    cal_scores, cal_y, _ = score_records(ds["calibration"], det, ds["node_metadata"])
    platt = PlattCalibrator().fit(cal_scores, cal_y)
    risk = EmpiricalRiskBandMapper(min_normal_samples=20).fit(cal_scores[cal_y == 0])

    eval_scores, eval_y, _ = score_records(ds["dev_eval"], det, ds["node_metadata"])
    eval_probs = platt.predict_proba(eval_scores)

    # Normal run with full metadata and balanced threshold
    res_full = analyze_false_positives_and_negatives(
        ds["dev_eval"],
        eval_scores,
        eval_probs,
        detector=det,
        explainer=explainer,
        risk_mapper=risk,
        operating_threshold=0.99,
        node_metadata=ds["node_metadata"],
    )
    assert "false_positive_analysis" in res_full
    assert "false_negative_analysis" in res_full
    assert "campaign_analysis" in res_full
    assert sum(v["total"] for v in res_full["risk_band_distribution"].values()) == len(ds["dev_eval"])

    # Missing node metadata -> safe fallback without crash
    res_missing = analyze_false_positives_and_negatives(
        ds["dev_eval"][:30],
        eval_scores[:30],
        eval_probs[:30],
        detector=det,
        explainer=explainer,
        risk_mapper=risk,
        operating_threshold=0.5,
        node_metadata={},
    )
    fp_aggs = res_missing["false_positive_analysis"]["aggregations"]
    if res_missing["false_positive_analysis"]["total_fp"] > 0:
        assert "unknown" in fp_aggs["by_node_type"]

    # Single-class subset (all normal)
    norm_only = [r for r in ds["dev_eval"] if r.ground_truth.synthetic_label == "normal"][:15]
    ns, ny, _ = score_records(norm_only, det, ds["node_metadata"])
    res_norm = analyze_false_positives_and_negatives(
        norm_only,
        ns,
        platt.predict_proba(ns),
        detector=det,
        explainer=explainer,
        risk_mapper=risk,
        operating_threshold=0.99,
        node_metadata=ds["node_metadata"],
    )
    assert res_norm["false_negative_analysis"]["total_fn"] == 0


def test_phase44_report_rendering_handles_minimal_payload() -> None:
    minimal = {
        "epistemic_note": "Synthetic benchmark note.",
        "memory_note": "tracemalloc note.",
        "development_datasets": {
            "DS-P44-DEV-4600": {
                "conditioned_detectors_fit_ms": 100.0,
                "splits": {"total_generated": 100, "train_normal": 45, "excluded_train_anomalies": 5, "calibration": 25, "dev_eval": 25},
                "models": {
                    "NodeTypeConditionedDetector": {"profiling": {"serialized_package_kb": 12.5}},
                },
            }
        },
        "held_out_test": {
            "dataset_uid": "DS-P44-TEST-4699",
            "dataset_gen_ms": 50.0,
            "total_records": 50,
            "normal_count": 40,
            "anomalous_count": 10,
            "models": {
                "NodeTypeConditionedDetector": {
                    "detection_metrics": {
                        "operating_threshold": 0.99,
                        "tp": 8, "tn": 38, "fp": 2, "fn": 2,
                        "accuracy": 0.92, "precision": 0.8, "recall": 0.8,
                        "f1_score": 0.8, "false_positive_rate": 0.05,
                        "false_negative_rate": 0.2, "roc_auc": 0.95, "pr_auc": 0.88,
                    },
                    "calibration_metrics": {
                        "uncalibrated": {"brier_score": 0.2, "ece": 0.3},
                        "platt": {"brier_score": 0.05, "ece": 0.02, "roc_auc": 0.95, "campaign_grouped_bootstrap_ci": {"roc_auc_ci_95": [0.9, 0.99]}},
                        "isotonic": {"brier_score": 0.06, "ece": 0.03},
                    },
                    "error_and_risk_analysis": {
                        "risk_band_distribution": {b: {"total": 10, "normal": 8, "anomalous": 2} for b in ("NORMAL", "LOW_WATCH", "ELEVATED", "HIGH", "CRITICAL")},
                        "false_positive_analysis": {"total_fp": 2, "explained_fp_count": 2, "aggregations": {"by_temporal_regime": {"off_hours": 2}, "by_node_type": {"endpoint": 2}, "by_fallback_status": {"false": 2}}},
                        "false_negative_analysis": {"total_fn": 2, "aggregations": {"by_anomaly_category": {"statistical": 2}, "by_campaign_stage": {"non_campaign": 2}, "by_score_deficit_range": {"moderate_0.01_to_0.05": 2}}},
                        "campaign_analysis": {"CMP-1": {"detected_events": 4, "total_events": 5}},
                    },
                    "explanation_stability": {
                        "high_confidence_anomalies": {
                            "eps_2pct": {"sample_count": 5, "top3_jaccard_mean": 0.95, "spearman_rho_mean": 0.98},
                            "eps_5pct": {"sample_count": 5, "top3_jaccard_mean": 0.90, "spearman_rho_mean": 0.95},
                        }
                    },
                    "explanation_faithfulness": {
                        "sample_count": 5,
                        "top1_score_drop_mean": 0.2, "top1_score_drop_std": 0.05,
                        "rand1_score_drop_mean": 0.05, "rand1_score_drop_std": 0.02,
                        "top3_score_drop_mean": 0.6, "top3_score_drop_std": 0.1,
                        "rand3_score_drop_mean": 0.1, "rand3_score_drop_std": 0.04,
                    },
                    "profiling": {"scoring_time_ms": 10.0, "explain_latency_ms_per_event": 2.0, "explain_peak_traced_kb": 12.0},
                }
            },
        },
    }
    md = render_phase44_report(minimal)
    assert "## 1. Executive Summary" in md
    assert "## 16. Recommendations for Subsequent Phases" in md
    assert "DS-P44-TEST-4699" in md
    assert "explained: `0`" in md
    assert "Operating threshold policy" in md


def test_isolation_forest_independent_deterministic_fp_fn_budgets() -> None:
    ds = build_phase44_dev_dataset(seed=4600, normal_count=120, anomalies_per_category=5)
    train_rows = [extract_ml_feature_dict(r) for r in ds["train_normal"]]
    iso = get_detector()
    if_exp = IsolationForestPerturbationExplainer(min_samples=25).fit(train_rows)

    subset = ds["dev_eval"][:60]
    norm_cnt = sum(1 for r in subset if r.ground_truth.synthetic_label == "normal")
    anom_cnt = len(subset) - norm_cnt
    assert norm_cnt > 5 and anom_cnt > 5

    # Force all normals -> FP and all anomalies -> FN using synthetic scores
    forced_scores = np.array(
        [0.95 if r.ground_truth.synthetic_label == "normal" else 0.05 for r in subset],
        dtype=float,
    )
    risk = EmpiricalRiskBandMapper(min_normal_samples=20).fit(np.linspace(0.0, 0.9, 30))

    r1 = analyze_false_positives_and_negatives(
        subset,
        forced_scores,
        forced_scores,
        detector=iso,
        explainer=if_exp,
        risk_mapper=risk,
        operating_threshold=0.35,
        node_metadata=ds["node_metadata"],
        max_if_fp_explanations=3,
        max_if_fn_explanations=3,
    )
    r2 = analyze_false_positives_and_negatives(
        subset,
        forced_scores,
        forced_scores,
        detector=iso,
        explainer=if_exp,
        risk_mapper=risk,
        operating_threshold=0.35,
        node_metadata=ds["node_metadata"],
        max_if_fp_explanations=3,
        max_if_fn_explanations=3,
    )
    r_full = analyze_false_positives_and_negatives(
        subset,
        forced_scores,
        forced_scores,
        detector=iso,
        explainer=if_exp,
        risk_mapper=risk,
        operating_threshold=0.35,
        node_metadata=ds["node_metadata"],
        max_if_fp_explanations=100,
        max_if_fn_explanations=100,
    )

    assert r1["false_positive_analysis"]["total_fp"] == norm_cnt
    assert r1["false_negative_analysis"]["total_fn"] == anom_cnt
    assert r1["false_positive_analysis"]["explained_fp_count"] == 3
    assert r1["false_negative_analysis"]["explained_fn_count"] == 3
    assert len(r1["false_positive_analysis"]["records_sample"]) == 3
    assert len(r1["false_negative_analysis"]["records_sample"]) == 3
    assert all(
        rec["explanation_method"] != "sampled_not_explained" and len(rec["top_contributing_features"]) > 0
        for rec in r1["false_positive_analysis"]["records_sample"]
    )
    assert all(
        len(rec["top_feature_attribution"]) > 0
        for rec in r1["false_negative_analysis"]["records_sample"]
    )
    assert r1["false_positive_analysis"]["dominant_driver_note"] is not None
    assert r1["false_positive_analysis"]["sampling_applied"] is True
    assert r1["false_negative_analysis"]["sampling_applied"] is True
    for agg_key in (
        "by_temporal_regime",
        "by_node_type",
        "by_service_role",
        "by_baseline_profile",
        "by_fallback_status",
        "by_risk_band",
    ):
        assert r1["false_positive_analysis"]["aggregations"][agg_key] == r_full["false_positive_analysis"]["aggregations"][agg_key]
    assert r1["false_negative_analysis"]["aggregations"] == r_full["false_negative_analysis"]["aggregations"]
    assert [x["record_uid"] for x in r1["false_positive_analysis"]["records_sample"]] == [
        x["record_uid"] for x in r2["false_positive_analysis"]["records_sample"]
    ]
    assert [x["record_uid"] for x in r1["false_negative_analysis"]["records_sample"]] == [
        x["record_uid"] for x in r2["false_negative_analysis"]["records_sample"]
    ]
