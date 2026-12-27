"""Held-out synthetic evaluation pipeline and report generation."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

import numpy as np
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)

from app.core.config import settings
from app.ml.dataset import CATEGORIES, build_dataset
from app.ml.detector import ANOMALY_SCORE_DEFINITION, CONFIDENCE_DEFINITION, DetectionResult, get_detector
from app.telemetry_engine.ground_truth import DatasetRecord, extract_ml_feature_dict, verify_no_ml_leakage
from app.telemetry_engine.temporal import TemporalConfig, active_maintenance_window, ensure_utc


def evaluate_detector(detector=None, threshold: float | None = None) -> dict[str, Any]:
    detector = detector or get_detector()
    limit = float(threshold if threshold is not None else settings.detection_threshold)
    _, test_rows = build_dataset()

    y_true = np.array([0 if sample.label == "normal" else 1 for sample in test_rows], dtype=int)
    scores: list[float] = []
    for sample in test_rows:
        result: DetectionResult = detector.evaluate(sample.features, threshold=limit)
        scores.append(result.anomaly_score)
    y_pred = np.array([1 if score >= limit else 0 for score in scores], dtype=int)

    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    by_category: dict[str, dict[str, Any]] = {}
    for category in CATEGORIES:
        indices = [i for i, sample in enumerate(test_rows) if sample.label == category]
        detected = int(np.sum(y_pred[indices] == 1))
        by_category[category] = {
            "samples": len(indices),
            "detected": detected,
            "recall": round(detected / len(indices), 4) if indices else 0.0,
            "mean_anomaly_score": round(float(np.mean([scores[i] for i in indices])), 4) if indices else 0.0,
        }

    normal_indices = [i for i, label in enumerate(y_true) if label == 0]
    return {
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
        "dataset": "Held-out reproducible synthetic telemetry (seed 42+1); normal baseline + 5 anomaly categories",
        "model": detector.metadata(),
        "threshold": limit,
        "confusion_matrix": {"true_negative": int(tn), "false_positive": int(fp), "false_negative": int(fn), "true_positive": int(tp)},
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "false_positive_rate": round(float(fp / max(fp + tn, 1)), 4),
        "normal_mean_score": round(float(np.mean([scores[i] for i in normal_indices])), 4),
        "anomaly_mean_score": round(float(np.mean([scores[i] for i, label in enumerate(y_true) if label == 1])), 4),
        "by_category": by_category,
        "score_definition": ANOMALY_SCORE_DEFINITION,
        "confidence_definition": CONFIDENCE_DEFINITION,
        "limitations": [
            "Synthetic data only; results do not prove effectiveness on real production networks.",
            "False positives can occur during legitimate load spikes, maintenance windows, or role changes.",
            "An anomaly score measures deviation from the synthetic baseline, not confirmed malicious intent.",
            "Threshold-margin confidence is not a calibrated probability.",
        ],
    }


def _safe_subset_fpr(y_true: np.ndarray, y_pred: np.ndarray, idxs: list[int]) -> dict[str, Any]:
    normal_idxs = [i for i in idxs if y_true[i] == 0]
    if not normal_idxs:
        return {
            "total_samples": len(idxs),
            "normal_support": 0,
            "false_positives": 0,
            "fpr": None,
            "status": "unavailable (no normal samples in subset)",
        }
    fp = int(sum(1 for i in normal_idxs if y_pred[i] == 1))
    return {
        "total_samples": len(idxs),
        "normal_support": len(normal_idxs),
        "false_positives": fp,
        "fpr": round(fp / len(normal_idxs), 4),
        "status": "available",
    }


def evaluate_detector_on_dataset(
    records: Sequence[DatasetRecord],
    detector=None,
    threshold: float | None = None,
    *,
    thresholds: Sequence[float] = (0.20, 0.35, 0.50, 0.65, 0.80),
    node_metadata: Optional[Mapping[int, tuple[str, str]]] = None,
    temporal_config: Optional[TemporalConfig] = None,
) -> dict[str, Any]:
    """Evaluate IsolationForestDetector strictly on observable FEATURE_NAMES from a Stage 3.5 dataset."""
    if not records:
        raise ValueError("records must not be empty")
    verify_no_ml_leakage(records)
    detector = detector or get_detector()
    limit = float(threshold if threshold is not None else settings.detection_threshold)
    t_cfg = temporal_config or TemporalConfig()

    y_true = np.array([0 if r.ground_truth.synthetic_label == "normal" else 1 for r in records], dtype=int)
    results: list[DetectionResult] = [
        detector.evaluate(extract_ml_feature_dict(r), threshold=limit) for r in records
    ]
    scores = np.array([res.anomaly_score for res in results], dtype=float)
    y_pred = np.array([1 if s >= limit else 0 for s in scores], dtype=int)

    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    unique_classes = set(y_true.tolist())
    if len(unique_classes) == 2:
        roc_auc: Optional[float] = round(float(roc_auc_score(y_true, scores)), 4)
        pr_auc: Optional[float] = round(float(average_precision_score(y_true, scores)), 4)
        auc_note = "available"
    else:
        roc_auc = None
        pr_auc = None
        auc_note = "unavailable (single-class ground truth; ROC-AUC and PR-AUC require both normal and anomalous samples)"

    # Threshold sweep
    threshold_sweep = []
    for th in thresholds:
        th_f = float(th)
        yp = np.array([1 if s >= th_f else 0 for s in scores], dtype=int)
        t_tn, t_fp, t_fn, t_tp = confusion_matrix(y_true, yp, labels=[0, 1]).ravel()
        threshold_sweep.append(
            {
                "threshold": th_f,
                "precision": round(float(precision_score(y_true, yp, zero_division=0)), 4),
                "recall": round(float(recall_score(y_true, yp, zero_division=0)), 4),
                "f1_score": round(float(f1_score(y_true, yp, zero_division=0)), 4),
                "fpr": round(float(t_fp / max(t_fp + t_tn, 1)), 4),
                "tp": int(t_tp),
                "fp": int(t_fp),
                "fn": int(t_fn),
                "tn": int(t_tn),
            }
        )

    # Detailed ground_truth_category + high-level anomaly_category breakdowns
    categories = sorted(
        {r.ground_truth.ground_truth_category for r in records if r.ground_truth.synthetic_label != "normal"}
    )
    by_category: dict[str, dict[str, Any]] = {}
    for cat in categories:
        idxs = [i for i, r in enumerate(records) if r.ground_truth.ground_truth_category == cat]
        det_cnt = int(np.sum(y_pred[idxs] == 1))
        by_category[cat] = {
            "samples": len(idxs),
            "detected": det_cnt,
            "missed": len(idxs) - det_cnt,
            "recall": round(det_cnt / len(idxs), 4) if idxs else None,
            "mean_anomaly_score": round(float(np.mean(scores[idxs])), 4) if idxs else None,
        }

    high_cats = sorted(
        {
            ("campaign" if r.ground_truth.campaign_uid else (r.ground_truth.anomaly_category or "other"))
            for r in records
            if r.ground_truth.synthetic_label != "normal"
        }
    )
    by_anomaly_category: dict[str, dict[str, Any]] = {}
    for hcat in high_cats:
        idxs = [
            i
            for i, r in enumerate(records)
            if r.ground_truth.synthetic_label != "normal"
            and ("campaign" if r.ground_truth.campaign_uid else (r.ground_truth.anomaly_category or "other")) == hcat
        ]
        det_cnt = int(np.sum(y_pred[idxs] == 1))
        by_anomaly_category[hcat] = {
            "samples": len(idxs),
            "detected": det_cnt,
            "missed": len(idxs) - det_cnt,
            "recall": round(det_cnt / len(idxs), 4) if idxs else None,
            "mean_anomaly_score": round(float(np.mean(scores[idxs])), 4) if idxs else None,
        }

    # Node-type and node-role FPR/recall breakdown
    by_node_type: dict[str, dict[str, Any]] = {}
    by_node_role: dict[str, dict[str, Any]] = {}
    if node_metadata:
        type_groups: dict[str, list[int]] = {}
        role_groups: dict[str, list[int]] = {}
        for i, r in enumerate(records):
            nt, role = node_metadata.get(r.observable.source_node_id, ("unknown", "unknown"))
            type_groups.setdefault(nt, []).append(i)
            role_groups.setdefault(role, []).append(i)
        for nt, idxs in sorted(type_groups.items()):
            anom_idxs = [i for i in idxs if y_true[i] == 1]
            entry = _safe_subset_fpr(y_true, y_pred, idxs)
            entry["anomalous_support"] = len(anom_idxs)
            entry["recall"] = (
                round(sum(1 for i in anom_idxs if y_pred[i] == 1) / len(anom_idxs), 4) if anom_idxs else None
            )
            by_node_type[nt] = entry
        for role, idxs in sorted(role_groups.items()):
            by_node_role[role] = _safe_subset_fpr(y_true, y_pred, idxs)

    # Temporal / maintenance regime FPR (strictly UTC:
    # - maintenance_window: active_maintenance_window() in UTC (default 02:00-04:59 UTC inclusive)
    # - peak_business_hours: weekdays 08:00-18:00 UTC (not IST or local time)
    # - off_hours: all remaining UTC hours)
    regime_groups: dict[str, list[int]] = {
        "maintenance_window": [],
        "peak_business_hours": [],
        "off_hours": [],
    }
    for i, r in enumerate(records):
        ts = ensure_utc(r.observable.timestamp)
        if active_maintenance_window(ts, t_cfg) is not None:
            regime_groups["maintenance_window"].append(i)
        elif 8 <= ts.hour <= 18 and ts.weekday() < 5:
            regime_groups["peak_business_hours"].append(i)
        else:
            regime_groups["off_hours"].append(i)
    by_temporal_regime = {reg: _safe_subset_fpr(y_true, y_pred, idxs) for reg, idxs in regime_groups.items()}

    # Campaign-level detection rate and latency
    cmp_groups: dict[str, list[tuple[int, DatasetRecord]]] = {}
    stage_groups: dict[str, list[int]] = {}
    for i, r in enumerate(records):
        if r.ground_truth.campaign_uid:
            cmp_groups.setdefault(r.ground_truth.campaign_uid, []).append((i, r))
            if r.ground_truth.campaign_stage:
                stage_groups.setdefault(r.ground_truth.campaign_stage, []).append(i)

    campaign_details: list[dict[str, Any]] = []
    detected_campaigns = 0
    latencies_events: list[int] = []
    latencies_seconds: list[float] = []
    for cuid, pairs in sorted(cmp_groups.items()):
        pairs.sort(key=lambda p: (p[1].observable.timestamp, p[1].observable.event_uid))
        t0 = pairs[0][1].observable.timestamp
        first_det_pos: Optional[int] = None
        first_det_sec: Optional[float] = None
        first_det_stage: Optional[str] = None
        for pos, (idx, rec) in enumerate(pairs, start=1):
            if y_pred[idx] == 1:
                first_det_pos = pos
                first_det_sec = round((rec.observable.timestamp - t0).total_seconds(), 3)
                first_det_stage = rec.ground_truth.campaign_stage
                break
        if first_det_pos is not None:
            detected_campaigns += 1
            latencies_events.append(first_det_pos)
            latencies_seconds.append(first_det_sec or 0.0)
        campaign_details.append(
            {
                "campaign_uid": cuid,
                "event_count": len(pairs),
                "detected": first_det_pos is not None,
                "events_to_first_detection": first_det_pos,
                "seconds_to_first_detection": first_det_sec,
                "first_detected_stage": first_det_stage,
            }
        )

    by_campaign_stage: dict[str, dict[str, Any]] = {}
    for stg, idxs in sorted(stage_groups.items()):
        det_cnt = int(sum(1 for i in idxs if y_pred[i] == 1))
        by_campaign_stage[stg] = {
            "samples": len(idxs),
            "detected": det_cnt,
            "recall": round(det_cnt / len(idxs), 4),
            "mean_anomaly_score": round(float(np.mean(scores[idxs])), 4),
        }

    # False-positive / false-negative error analysis
    fp_feature_counts: dict[str, int] = {}
    for i in range(len(records)):
        if y_true[i] == 0 and y_pred[i] == 1:
            top_feats = results[i].feature_contributions.get("top_features", [])
            if top_feats:
                lead = top_feats[0]["feature"]
                fp_feature_counts[lead] = fp_feature_counts.get(lead, 0) + 1

    missed_categories = sorted(
        [(cat, info["missed"], info["samples"], info["recall"]) for cat, info in by_category.items() if info["missed"] > 0],
        key=lambda x: x[1],
        reverse=True,
    )

    fpr_val = round(float(fp / (fp + tn)), 4) if (fp + tn) > 0 else None
    fnr_val = round(float(fn / (fn + tp)), 4) if (fn + tp) > 0 else None
    spec_val = round(float(tn / (tn + fp)), 4) if (fp + tn) > 0 else None
    rec_val = round(float(recall_score(y_true, y_pred, zero_division=0)), 4)
    bal_acc = round(0.5 * (rec_val + spec_val), 4) if spec_val is not None else None

    return {
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
        "model": detector.metadata(),
        "threshold": limit,
        "total_records": len(records),
        "normal_support": int(tn + fp),
        "anomalous_support": int(tp + fn),
        "confusion_matrix": {
            "true_negative": int(tn),
            "false_positive": int(fp),
            "false_negative": int(fn),
            "true_positive": int(tp),
        },
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": rec_val,
        "specificity": spec_val,
        "balanced_accuracy": bal_acc,
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "false_positive_rate": fpr_val,
        "false_negative_rate": fnr_val,
        "roc_auc": roc_auc,
        "pr_auc": pr_auc,
        "auc_status": auc_note,
        "threshold_sweep": threshold_sweep,
        "by_anomaly_category": by_anomaly_category,
        "by_category": by_category,
        "by_node_type": by_node_type,
        "by_node_role": by_node_role,
        "by_temporal_regime": by_temporal_regime,
        "campaign_detection": {
            "total_campaigns": len(cmp_groups),
            "detected_campaigns": detected_campaigns,
            "campaign_detection_rate": round(detected_campaigns / len(cmp_groups), 4) if cmp_groups else None,
            "mean_events_to_first_detection": round(float(np.mean(latencies_events)), 2) if latencies_events else None,
            "mean_seconds_to_first_detection": round(float(np.mean(latencies_seconds)), 2) if latencies_seconds else None,
            "latency_definition": (
                "Offline first-flagged-event latency (not real-time alert latency): 1-indexed event offset "
                "and elapsed seconds from the campaign's earliest timestamp to its first flagged event "
                "(is_anomaly=True). Measures individual event flagging only, not coordinated attack recognition."
            ),
            "campaigns": campaign_details,
            "by_stage": by_campaign_stage,
        },
        "error_analysis": {
            "false_positive_lead_features": dict(sorted(fp_feature_counts.items(), key=lambda kv: kv[1], reverse=True)),
            "missed_categories": [
                {"category": c, "missed": m, "samples": s, "recall": r} for c, m, s, r in missed_categories
            ],
        },
    }


def write_evaluation_report(report: dict[str, Any], path: Path | None = None) -> Path:
    target = path or Path(__file__).resolve().parents[3] / "docs" / "ML_EVALUATION.md"
    target.parent.mkdir(parents=True, exist_ok=True)
    cm = report["confusion_matrix"]
    model = report["model"]
    lines = [
        "# ML Evaluation — Synthetic Anomaly Detection",
        "",
        f"Generated: {report['evaluated_at']}",
        "",
        "## Dataset",
        "",
        report["dataset"],
        "",
        "## Model",
        "",
        f"- Algorithm: {model['algorithm']}",
        f"- Version: `{model['model_version']}`",
        f"- Training samples (normal baseline only): {model['training_samples']}",
        f"- Seed: {model['seed']}, estimators: {model['n_estimators']}",
        f"- Decision threshold: {report['threshold']}",
        f"- Anomaly score: {ANOMALY_SCORE_DEFINITION}",
        f"- Confidence: {CONFIDENCE_DEFINITION}",
        "",
        "## Held-out Evaluation Metrics",
        "",
        f"- Precision: **{report['precision']:.4f}**",
        f"- Recall: **{report['recall']:.4f}**",
        f"- F1-score: **{report['f1_score']:.4f}**",
        f"- False-positive rate: **{report['false_positive_rate']:.4f}**",
        f"- Mean anomaly score (normal): {report['normal_mean_score']:.4f}",
        f"- Mean anomaly score (anomalous): {report['anomaly_mean_score']:.4f}",
        "",
        "### Confusion Matrix",
        "",
        "| | Predicted Normal | Predicted Anomaly |",
        "|---|---:|---:|",
        f"| Actual Normal | {cm['true_negative']} | {cm['false_positive']} |",
        f"| Actual Anomaly | {cm['false_negative']} | {cm['true_positive']} |",
        "",
        "### Detection by Synthetic Category",
        "",
        "| Category | Samples | Detected | Recall | Mean Score |",
        "|---|---:|---:|---:|---:|",
    ]
    for category, metrics in report["by_category"].items():
        lines.append(
            f"| {category} | {metrics['samples']} | {metrics['detected']} | "
            f"{metrics['recall']:.4f} | {metrics['mean_anomaly_score']:.4f} |"
        )
    lines += ["", "## Limitations and False Positives", ""]
    for item in report["limitations"]:
        lines.append(f"- {item}")
    lines += [
        "",
        "Reproduce with: `cd backend && python -m app.ml.evaluation`",
        "",
    ]
    target.write_text("\n".join(lines), encoding="utf-8")
    (target.parent.parent / "backend" / "app" / "ml" / "artifacts" / "evaluation.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )
    return target


if __name__ == "__main__":
    results = evaluate_detector()
    written = write_evaluation_report(results)
    print(json.dumps({k: v for k, v in results.items() if k != "model"}, indent=2))
    print(f"Report written to {written}")
