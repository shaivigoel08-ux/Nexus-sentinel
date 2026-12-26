"""Held-out synthetic evaluation pipeline and report generation."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Sequence

import numpy as np
from sklearn.metrics import confusion_matrix, f1_score, precision_score, recall_score

from app.core.config import settings
from app.ml.dataset import CATEGORIES, build_dataset
from app.ml.detector import ANOMALY_SCORE_DEFINITION, CONFIDENCE_DEFINITION, DetectionResult, get_detector
from app.telemetry_engine.ground_truth import DatasetRecord, extract_ml_feature_dict, verify_no_ml_leakage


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


def evaluate_detector_on_dataset(
    records: Sequence[DatasetRecord],
    detector=None,
    threshold: float | None = None,
) -> dict[str, Any]:
    """Evaluate IsolationForestDetector strictly on observable FEATURE_NAMES from a Stage 3.5 dataset."""
    if not records:
        raise ValueError("records must not be empty")
    verify_no_ml_leakage(records)
    detector = detector or get_detector()
    limit = float(threshold if threshold is not None else settings.detection_threshold)

    y_true = np.array([0 if r.ground_truth.synthetic_label == "normal" else 1 for r in records], dtype=int)
    scores = [detector.evaluate(extract_ml_feature_dict(r), threshold=limit).anomaly_score for r in records]
    y_pred = np.array([1 if s >= limit else 0 for s in scores], dtype=int)

    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    categories = sorted({r.ground_truth.ground_truth_category for r in records if r.ground_truth.synthetic_label != "normal"})
    by_category: dict[str, dict[str, Any]] = {}
    for cat in categories:
        idxs = [i for i, r in enumerate(records) if r.ground_truth.ground_truth_category == cat]
        det_cnt = int(np.sum(y_pred[idxs] == 1))
        by_category[cat] = {
            "samples": len(idxs),
            "detected": det_cnt,
            "recall": round(det_cnt / len(idxs), 4) if idxs else 0.0,
            "mean_anomaly_score": round(float(np.mean([scores[i] for i in idxs])), 4) if idxs else 0.0,
        }

    return {
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
        "model": detector.metadata(),
        "threshold": limit,
        "total_records": len(records),
        "confusion_matrix": {"true_negative": int(tn), "false_positive": int(fp), "false_negative": int(fn), "true_positive": int(tp)},
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "false_positive_rate": round(float(fp / max(fp + tn, 1)), 4),
        "false_negative_rate": round(float(fn / max(fn + tp, 1)), 4),
        "by_category": by_category,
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
