"""Phase 4.3 research benchmark: node-aware and temporal-conditioned anomaly detection.

Evaluates four architectures (Global, Temporal-Conditioned, Node-Type-Conditioned,
and Hybrid Hierarchical) alongside the frozen IsolationForest v1.0.0 reference
baseline on independent Phase 4.3 datasets (DS-P43-DEV-4500..4502 and held-out
DS-P43-TEST-4599).
"""

from __future__ import annotations

import json
import pickle
import time
import tracemalloc
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Sequence

import numpy as np
from sklearn.metrics import average_precision_score, roc_auc_score
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.ml.benchmark import BENCHMARK_TEMPORAL_CONFIG
from app.ml.comparison import (
    _generate_stratified_normal_records,
    _wilson_ci,
    calibrate_threshold_for_target_fpr,
)
from app.ml.conditioned import (
    ConditionedObservation,
    GlobalConditionedDetector,
    HybridConditionedDetector,
    NodeTypeConditionedDetector,
    TemporalConditionedDetector,
    TemporalRegimeClassifier,
    _BaseConditionedDetector,
)
from app.ml.detector import get_detector
from app.models.sentinel import Department, NetworkConnection, NetworkNode, NetworkZone
from app.telemetry_engine.campaigns import CampaignConfig
from app.telemetry_engine.datasets import DatasetConfig, generate_dataset, split_dataset
from app.telemetry_engine.ground_truth import (
    DatasetRecord,
    extract_ml_feature_dict,
    verify_no_ml_leakage,
)
from app.telemetry_engine.normal import TopologyTrafficIndex
from app.twin.generator import seed_enterprise_twin

ARTIFACT_PATH = Path(__file__).resolve().parent / "artifacts" / "phase4_3_node_temporal_comparison.json"
REPORT_PATH = Path(__file__).resolve().parents[3] / "docs" / "phase4" / "PHASE_4_3_NODE_AWARE_TEMPORAL_CONDITIONING.md"

DEV_SEEDS: tuple[int, ...] = (4500, 4501, 4502)
HELD_OUT_SEED = 4599
TARGET_FPR = 0.05


def _extract_node_role(node: Any) -> str:
    """Extract the primary service role from a NetworkNode, falling back to node_type."""
    roles = getattr(node, "service_roles", None)
    if isinstance(roles, (list, tuple)) and roles and isinstance(roles[0], str) and roles[0].strip():
        return roles[0].strip()
    node_type = getattr(node, "node_type", None)
    if isinstance(node_type, str) and node_type.strip():
        return node_type.strip()
    return "unknown"


def _load_twin_context():
    """Create a fresh in-memory Digital Twin and return (index, connections, node_metadata)."""
    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng)
    try:
        with Sess() as db:
            seed_enterprise_twin(db, seed=42)
            db.commit()
            nodes = list(db.scalars(select(NetworkNode).order_by(NetworkNode.id)).all())
            connections = list(db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all())
            dept_codes = dict(db.execute(select(Department.id, Department.code)).all())
            zone_codes = dict(db.execute(select(NetworkZone.id, NetworkZone.code)).all())
            index = TopologyTrafficIndex(nodes, connections, department_codes=dept_codes, zone_codes=zone_codes)
            node_metadata = {
                n.id: {
                    "node_code": n.code,
                    "node_type": n.node_type,
                    "node_role": _extract_node_role(n),
                    "department_id": n.department_id,
                    "zone_id": n.zone_id,
                }
                for n in nodes
            }
            return nodes, index, connections, node_metadata
    finally:
        eng.dispose()


def build_phase43_dataset(
    *,
    seed: int,
    dataset_uid: str,
    normal_count: int = 480,
    anomalies_per_category: int = 18,
    train_ratio: float = 0.60,
    val_ratio: float = 0.20,
    test_ratio: float = 0.20,
) -> dict[str, Any]:
    """Generate an independent, leakage-verified Phase 4.3 dataset and splits."""
    nodes, index, connections, node_metadata = _load_twin_context()
    endpoints = [n for n in nodes if n.node_type == "endpoint"]
    servers = [n for n in nodes if n.node_type == "server"]
    databases = [n for n in nodes if n.node_type == "database"]
    ept = endpoints[seed % len(endpoints)]
    srv = servers[seed % len(servers)]
    db_node = databases[seed % len(databases)]

    start_utc = datetime(2026, 2, 2, 0, 0, tzinfo=timezone.utc)
    end_utc = datetime(2026, 2, 3, 0, 0, tzinfo=timezone.utc)

    norm_records = _generate_stratified_normal_records(
        index,
        dataset_uid=dataset_uid,
        seed=seed + 1,
        start_utc=start_utc,
        normal_count=normal_count,
    )
    cfg = DatasetConfig(
        name=f"phase4-3-{dataset_uid.lower()}",
        dataset_uid=dataset_uid,
        seed=seed,
        start_utc=start_utc,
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
                start_utc=start_utc + timedelta(hours=14),
            ),
            CampaignConfig(
                "lateral_movement_campaign",
                source_node_id=ept.id,
                target_node_id=db_node.id,
                seed=seed + 20,
                start_utc=start_utc + timedelta(hours=16),
            ),
            CampaignConfig(
                "data_exfiltration_campaign",
                source_node_id=srv.id,
                target_node_id=db_node.id,
                seed=seed + 30,
                start_utc=start_utc + timedelta(hours=18),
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
        val_ratio=val_ratio,
        test_ratio=test_ratio,
        strategy="campaign_grouped",
    )
    train_normal = [r for r in splits.train if r.ground_truth.synthetic_label == "normal"]
    return {
        "dataset_uid": dataset_uid,
        "seed": seed,
        "node_metadata": node_metadata,
        "records": combined,
        "train_normal": train_normal,
        "validation": list(splits.validation),
        "evaluation": list(splits.test),
    }


def to_conditioned_observations(
    records: Sequence[DatasetRecord],
    node_metadata: dict[int, dict[str, Any]],
) -> list[ConditionedObservation]:
    """Convert DatasetRecords to ConditionedObservations with zero ground-truth leakage."""
    obs: list[ConditionedObservation] = []
    for rec in records:
        meta = node_metadata.get(rec.observable.source_node_id, {})
        obs.append(
            ConditionedObservation(
                features=extract_ml_feature_dict(rec),
                node_type=meta.get("node_type"),
                timestamp_utc=rec.observable.timestamp,
            )
        )
    return obs


def _binary_metrics(y_true: list[int], y_pred: list[int], scores: list[float]) -> dict[str, Any]:
    tp = sum(1 for yt, yp in zip(y_true, y_pred) if yt == 1 and yp == 1)
    tn = sum(1 for yt, yp in zip(y_true, y_pred) if yt == 0 and yp == 0)
    fp = sum(1 for yt, yp in zip(y_true, y_pred) if yt == 0 and yp == 1)
    fn = sum(1 for yt, yp in zip(y_true, y_pred) if yt == 1 and yp == 0)
    total = len(y_true)
    pos = tp + fn
    neg = tn + fp

    accuracy = round((tp + tn) / total, 6) if total > 0 else None
    precision = round(tp / (tp + fp), 6) if (tp + fp) > 0 else None
    recall = round(tp / pos, 6) if pos > 0 else None
    specificity = round(tn / neg, 6) if neg > 0 else None
    balanced_accuracy = (
        round(0.5 * (recall + specificity), 6)
        if (recall is not None and specificity is not None)
        else None
    )
    if precision is not None and recall is not None:
        f1 = round(2 * precision * recall / (precision + recall), 6) if (precision + recall) > 0 else 0.0
    else:
        f1 = None
    fpr = round(fp / neg, 6) if neg > 0 else None
    fnr = round(fn / pos, 6) if pos > 0 else None
    if neg > 0:
        ci_low, ci_high = _wilson_ci(fp, neg)
        fpr_ci: list[float] | None = [round(ci_low, 6), round(ci_high, 6)]
    else:
        fpr_ci = None

    roc_auc: float | None = None
    pr_auc: float | None = None
    if len(set(y_true)) == 2:
        roc_auc = round(float(roc_auc_score(y_true, scores)), 6)
        pr_auc = round(float(average_precision_score(y_true, scores)), 6)

    return {
        "total": total,
        "positives": pos,
        "negatives": neg,
        "tp": tp,
        "tn": tn,
        "fp": fp,
        "fn": fn,
        "accuracy": accuracy,
        "precision": precision,
        "recall": recall,
        "specificity": specificity,
        "balanced_accuracy": balanced_accuracy,
        "f1_score": f1,
        "false_positive_rate": fpr,
        "false_negative_rate": fnr,
        "fpr_wilson_95_ci": fpr_ci,
        "roc_auc": roc_auc,
        "pr_auc": pr_auc,
    }


def evaluate_conditioned_on_records(
    records: Sequence[DatasetRecord],
    detector: Any,
    *,
    threshold: float,
    node_metadata: dict[int, dict[str, Any]],
) -> dict[str, Any]:
    """Evaluate a conditioned or baseline detector across all slices without leakage."""
    classifier = TemporalRegimeClassifier(BENCHMARK_TEMPORAL_CONFIG)
    y_true: list[int] = []
    y_pred: list[int] = []
    scores: list[float] = []

    by_regime: dict[str, list[tuple[int, int, float]]] = {}
    by_node_type: dict[str, list[tuple[int, int, float]]] = {}
    by_node_role: dict[str, list[tuple[int, int, float]]] = {}
    by_category: dict[str, list[tuple[int, int]]] = {}
    campaigns: dict[str, list[int]] = {}
    fallback_count = 0

    for rec in records:
        features = extract_ml_feature_dict(rec)
        meta = node_metadata.get(rec.observable.source_node_id, {})
        node_type = meta.get("node_type", "unknown")
        node_role = meta.get("node_role", "unknown")
        regime = classifier.classify(rec.observable.timestamp) or "unknown"

        if isinstance(detector, _BaseConditionedDetector):
            res = detector.evaluate_with_context(
                features,
                node_type=node_type,
                timestamp_utc=rec.observable.timestamp,
                threshold=threshold,
            )
            ctx = detector.resolve_context(
                node_type=node_type,
                timestamp_utc=rec.observable.timestamp,
            )
            if ctx["fallback_used"]:
                fallback_count += 1
        else:
            res = detector.evaluate(features, threshold=threshold)

        yt = 1 if rec.ground_truth.synthetic_label != "normal" else 0
        yp = 1 if res.is_anomaly else 0
        sc = float(res.anomaly_score)

        y_true.append(yt)
        y_pred.append(yp)
        scores.append(sc)
        by_regime.setdefault(regime, []).append((yt, yp, sc))
        by_node_type.setdefault(node_type, []).append((yt, yp, sc))
        by_node_role.setdefault(node_role, []).append((yt, yp, sc))
        if yt == 1:
            cat = rec.ground_truth.ground_truth_category or rec.ground_truth.synthetic_label
            by_category.setdefault(cat, []).append((yt, yp))
        if rec.ground_truth.campaign_uid:
            campaigns.setdefault(rec.ground_truth.campaign_uid, []).append(yp)

    overall = _binary_metrics(y_true, y_pred, scores)
    overall["threshold"] = round(float(threshold), 6)
    overall["fallback_rate"] = round(fallback_count / len(records), 6) if records else 0.0

    def _slice_metrics(bucket: dict[str, list[tuple[int, int, float]]]) -> dict[str, Any]:
        return {
            key: _binary_metrics([x[0] for x in vals], [x[1] for x in vals], [x[2] for x in vals])
            for key, vals in sorted(bucket.items())
        }

    cat_metrics = {
        cat: {
            "total": len(vals),
            "detected": sum(yp for _, yp in vals),
            "recall": round(sum(yp for _, yp in vals) / len(vals), 6) if vals else 0.0,
        }
        for cat, vals in sorted(by_category.items())
    }
    campaigns_detected = sum(1 for preds in campaigns.values() if any(preds))
    return {
        "overall": overall,
        "by_temporal_regime": _slice_metrics(by_regime),
        "by_node_type": _slice_metrics(by_node_type),
        "by_node_role": _slice_metrics(by_node_role),
        "by_anomaly_category": cat_metrics,
        "campaign_detection": {
            "total_campaigns": len(campaigns),
            "campaigns_detected": campaigns_detected,
            "campaign_detection_rate": round(campaigns_detected / len(campaigns), 6) if campaigns else 0.0,
        },
    }


def _calibrate_conditioned(
    detector: _BaseConditionedDetector,
    val_records: Sequence[DatasetRecord],
    node_metadata: dict[int, dict[str, Any]],
    target_fpr: float = TARGET_FPR,
) -> dict[str, Any]:
    val_scores: list[float] = []
    val_y: list[int] = []
    for rec in val_records:
        meta = node_metadata.get(rec.observable.source_node_id, {})
        res = detector.evaluate_with_context(
            extract_ml_feature_dict(rec),
            node_type=meta.get("node_type"),
            timestamp_utc=rec.observable.timestamp,
        )
        val_scores.append(float(res.anomaly_score))
        val_y.append(1 if rec.ground_truth.synthetic_label != "normal" else 0)
    return calibrate_threshold_for_target_fpr(val_scores, val_y, target_fpr)


def _profile_architecture(
    name: str,
    factory: Callable[[], _BaseConditionedDetector],
    train_obs: Sequence[ConditionedObservation],
    eval_records: Sequence[DatasetRecord],
    node_metadata: dict[int, dict[str, Any]],
) -> dict[str, Any]:
    tracemalloc.start()
    t0 = time.perf_counter()
    detector = factory()
    detector.fit(train_obs)
    fit_ms = (time.perf_counter() - t0) * 1000.0
    retained_bytes, fit_peak_bytes = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    sample_slice = list(eval_records[: min(200, len(eval_records))])
    # Warm-up pass before latency & inference allocation measurement
    for rec in sample_slice[: min(20, len(sample_slice))]:
        meta = node_metadata.get(rec.observable.source_node_id, {})
        detector.evaluate_with_context(
            extract_ml_feature_dict(rec),
            node_type=meta.get("node_type"),
            timestamp_utc=rec.observable.timestamp,
        )

    latencies_ms: list[float] = []
    tracemalloc.start()
    for rec in sample_slice:
        meta = node_metadata.get(rec.observable.source_node_id, {})
        features = extract_ml_feature_dict(rec)
        t_ev = time.perf_counter()
        detector.evaluate_with_context(
            features,
            node_type=meta.get("node_type"),
            timestamp_utc=rec.observable.timestamp,
        )
        latencies_ms.append((time.perf_counter() - t_ev) * 1000.0)
    _, infer_peak_bytes = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    avg_infer_ms = float(np.mean(latencies_ms)) if latencies_ms else 0.0
    median_infer_ms = float(np.median(latencies_ms)) if latencies_ms else 0.0
    size_kb = len(pickle.dumps(detector)) / 1024.0
    return {
        "model_key": name,
        "fit_time_ms": round(fit_ms, 3),
        "fit_peak_traced_mb": round(fit_peak_bytes / (1024 * 1024), 4),
        "retained_model_traced_mb": round(retained_bytes / (1024 * 1024), 4),
        "inference_peak_traced_mb": round(infer_peak_bytes / (1024 * 1024), 4),
        "avg_inference_latency_ms": round(avg_infer_ms, 4),
        "median_inference_latency_ms": round(median_infer_ms, 4),
        "model_size_kb": round(size_kb, 2),
        "memory_measurement_note": "tracemalloc measures Python-tracked allocations only, not total process RSS.",
    }


def _run_robustness_checks(
    hybrid: HybridConditionedDetector,
    node_conditioned: NodeTypeConditionedDetector,
    sample_features: dict[str, float],
) -> dict[str, Any]:
    unknown_type_ctx = hybrid.resolve_context(
        node_type="quantum_router",
        timestamp_utc=datetime(2026, 2, 2, 3, 0, tzinfo=timezone.utc),
    )
    missing_meta_ctx = hybrid.resolve_context(node_type=None, timestamp_utc=None)
    sparse_db_ctx = node_conditioned.resolve_context(
        node_type="database",
        timestamp_utc=datetime(2026, 2, 2, 12, 0, tzinfo=timezone.utc),
    )
    maint_res = hybrid.evaluate_with_context(
        sample_features,
        node_type="endpoint",
        timestamp_utc=datetime(2026, 2, 2, 3, 30, tzinfo=timezone.utc),
    )
    peak_res = hybrid.evaluate_with_context(
        sample_features,
        node_type="endpoint",
        timestamp_utc=datetime(2026, 2, 2, 12, 30, tzinfo=timezone.utc),
    )
    malformed_res = hybrid.evaluate_with_context(
        {**sample_features, "bytes_sent": float("nan"), "cpu_usage": float("inf")},
        node_type="endpoint",
        timestamp_utc=datetime(2026, 2, 2, 12, 30, tzinfo=timezone.utc),
    )
    return {
        "unknown_node_type_fallback": unknown_type_ctx,
        "missing_metadata_fallback": missing_meta_ctx,
        "sparse_database_fallback": sparse_db_ctx,
        "maintenance_to_peak_transition": {
            "maintenance_score": maint_res.anomaly_score,
            "peak_score": peak_res.anomaly_score,
            "score_delta": round(abs(maint_res.anomaly_score - peak_res.anomaly_score), 6),
        },
        "malformed_non_finite_handling": {
            "anomaly_score": malformed_res.anomaly_score,
            "is_anomaly": malformed_res.is_anomaly,
            "finite_score": bool(np.isfinite(malformed_res.anomaly_score)),
        },
    }


def run_phase43_research(*, write_outputs: bool = True) -> dict[str, Any]:
    """Execute the full Phase 4.3 node-aware & temporal-conditioning benchmark."""
    architectures: dict[str, Callable[[], _BaseConditionedDetector]] = {
        "GlobalMahalanobis": lambda: GlobalConditionedDetector(min_samples_per_group=25),
        "TemporalConditioned": lambda: TemporalConditionedDetector(min_samples_per_group=25),
        "NodeTypeConditioned": lambda: NodeTypeConditionedDetector(min_samples_per_group=25),
        "HybridConditioned": lambda: HybridConditionedDetector(min_samples_per_group=25),
    }

    primary_dev = build_phase43_dataset(seed=DEV_SEEDS[0], dataset_uid=f"DS-P43-DEV-{DEV_SEEDS[0]}")
    held_out = build_phase43_dataset(
        seed=HELD_OUT_SEED,
        dataset_uid=f"DS-P43-TEST-{HELD_OUT_SEED}",
        normal_count=480,
        anomalies_per_category=20,
    )

    train_obs = to_conditioned_observations(primary_dev["train_normal"], primary_dev["node_metadata"])
    trained: dict[str, _BaseConditionedDetector] = {}
    calibrations: dict[str, dict[str, Any]] = {}
    held_out_results: dict[str, dict[str, Any]] = {}
    profiling: list[dict[str, Any]] = []

    for name, factory in architectures.items():
        det = factory().fit(train_obs)
        cal = _calibrate_conditioned(det, primary_dev["validation"], primary_dev["node_metadata"], TARGET_FPR)
        trained[name] = det
        calibrations[name] = cal
        held_out_results[name] = evaluate_conditioned_on_records(
            held_out["records"],
            det,
            threshold=float(cal["threshold"]),
            node_metadata=held_out["node_metadata"],
        )
        profiling.append(
            _profile_architecture(
                name,
                factory,
                train_obs,
                held_out["records"],
                held_out["node_metadata"],
            )
        )

    iso_detector = get_detector()
    held_out_results["IsolationForest-v1.0.0"] = evaluate_conditioned_on_records(
        held_out["records"],
        iso_detector,
        threshold=float(iso_detector.threshold),
        node_metadata=held_out["node_metadata"],
    )

    multi_seed: dict[str, dict[str, Any]] = {name: {"runs": []} for name in architectures}
    for seed in DEV_SEEDS:
        ds = build_phase43_dataset(seed=seed, dataset_uid=f"DS-P43-DEV-{seed}")
        obs = to_conditioned_observations(ds["train_normal"], ds["node_metadata"])
        for name, factory in architectures.items():
            det = factory().fit(obs)
            cal = _calibrate_conditioned(det, ds["validation"], ds["node_metadata"], TARGET_FPR)
            ev = evaluate_conditioned_on_records(
                ds["evaluation"],
                det,
                threshold=float(cal["threshold"]),
                node_metadata=ds["node_metadata"],
            )
            maint_fpr = ev["by_temporal_regime"].get("maintenance_window", {}).get("false_positive_rate")
            multi_seed[name]["runs"].append(
                {
                    "seed": seed,
                    "dataset_uid": ds["dataset_uid"],
                    "threshold": cal["threshold"],
                    "roc_auc": ev["overall"]["roc_auc"],
                    "pr_auc": ev["overall"]["pr_auc"],
                    "f1_score": ev["overall"]["f1_score"],
                    "false_positive_rate": ev["overall"]["false_positive_rate"],
                    "maintenance_window_fpr": maint_fpr,
                }
            )

    for name, entry in multi_seed.items():
        runs = entry["runs"]
        maint_vals = [r["maintenance_window_fpr"] for r in runs if r["maintenance_window_fpr"] is not None]
        f1_vals = [r["f1_score"] for r in runs if r["f1_score"] is not None]
        fpr_vals = [r["false_positive_rate"] for r in runs if r["false_positive_rate"] is not None]
        roc_vals = [r["roc_auc"] for r in runs if r["roc_auc"] is not None]
        entry["summary"] = {
            "roc_auc_mean": round(float(np.mean(roc_vals)), 6) if roc_vals else None,
            "roc_auc_std": round(float(np.std(roc_vals)), 6) if roc_vals else None,
            "f1_mean": round(float(np.mean(f1_vals)), 6) if f1_vals else None,
            "f1_std": round(float(np.std(f1_vals)), 6) if f1_vals else None,
            "fpr_mean": round(float(np.mean(fpr_vals)), 6) if fpr_vals else None,
            "maintenance_fpr_mean": round(float(np.mean(maint_vals)), 6) if maint_vals else None,
        }

    sample_features = extract_ml_feature_dict(held_out["records"][0])
    robustness = _run_robustness_checks(
        trained["HybridConditioned"],  # type: ignore[arg-type]
        trained["NodeTypeConditioned"],  # type: ignore[arg-type]
        sample_features,
    )

    payload: dict[str, Any] = {
        "phase": "4.3",
        "title": "Node-Aware & Temporal-Conditioned Anomaly Detection Research",
        "datasets": {
            "primary_development": {
                "dataset_uid": primary_dev["dataset_uid"],
                "train_normal_count": len(primary_dev["train_normal"]),
                "validation_count": len(primary_dev["validation"]),
                "evaluation_count": len(primary_dev["evaluation"]),
            },
            "held_out_test": {
                "dataset_uid": held_out["dataset_uid"],
                "total_records": len(held_out["records"]),
            },
            "multi_seed_uids": [f"DS-P43-DEV-{s}" for s in DEV_SEEDS],
        },
        "target_fpr": TARGET_FPR,
        "calibrations": calibrations,
        "held_out_evaluation": held_out_results,
        "multi_seed_stability": multi_seed,
        "profile_inventory": trained["HybridConditioned"].profile_inventory(),
        "robustness_and_fallbacks": robustness,
        "resource_profiling": profiling,
    }

    if write_outputs:
        ARTIFACT_PATH.parent.mkdir(parents=True, exist_ok=True)
        ARTIFACT_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
        REPORT_PATH.write_text(render_markdown_report(payload), encoding="utf-8")

    return payload


def _fmt_metric(val: float | None, decimals: int = 4) -> str:
    return f"{val:.{decimals}f}" if val is not None else "N/A"


def render_markdown_report(payload: dict[str, Any]) -> str:
    """Render a reproducible Markdown report directly from the JSON payload."""
    held = payload["held_out_evaluation"]
    lines = [
        "# NEXUS SENTINEL — Phase 4.3 Node-Aware & Temporal-Conditioned Detection Report",
        "",
        "## 1. Experimental Isolation & Datasets",
        "",
        f"- **Primary Development Dataset**: `{payload['datasets']['primary_development']['dataset_uid']}` "
        f"(train normal: {payload['datasets']['primary_development']['train_normal_count']}, "
        f"validation: {payload['datasets']['primary_development']['validation_count']})",
        f"- **Independent Held-Out Test Dataset**: `{payload['datasets']['held_out_test']['dataset_uid']}` "
        f"(total records: {payload['datasets']['held_out_test']['total_records']})",
        f"- **Multi-Seed Datasets**: {', '.join(f'`{u}`' for u in payload['datasets']['multi_seed_uids'])}",
        f"- **Calibration Target**: Validation-only target FPR = `{payload['target_fpr']:.2f}`",
        "",
        "## 2. Held-Out Overall Comparison (`DS-P43-TEST-4599`)",
        "",
        "| Architecture | Threshold | ROC-AUC | PR-AUC | Recall | Precision | F1 | Overall FPR (95% CI) | Maintenance FPR |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |",
    ]
    for model_name, res in held.items():
        ov = res["overall"]
        maint_fpr = res["by_temporal_regime"].get("maintenance_window", {}).get("false_positive_rate")
        ci = ov["fpr_wilson_95_ci"]
        ci_str = f"[{ci[0]:.4f}, {ci[1]:.4f}]" if ci is not None else "N/A"
        lines.append(
            f"| {model_name} | {_fmt_metric(ov['threshold'])} | {_fmt_metric(ov['roc_auc'])} | {_fmt_metric(ov['pr_auc'])} | "
            f"{_fmt_metric(ov['recall'])} | {_fmt_metric(ov['precision'])} | {_fmt_metric(ov['f1_score'])} | "
            f"{_fmt_metric(ov['false_positive_rate'])} {ci_str} | {_fmt_metric(maint_fpr)} |"
        )

    lines.extend([
        "",
        "## 3. Temporal Regime False-Positive Rate Breakdown",
        "",
        "| Architecture | Maintenance Window FPR | Peak Business Hours FPR | Off Hours FPR |",
        "| --- | ---: | ---: | ---: |",
    ])
    for model_name, res in held.items():
        reg = res["by_temporal_regime"]
        mw = reg.get("maintenance_window", {}).get("false_positive_rate")
        pk = reg.get("peak_business_hours", {}).get("false_positive_rate")
        oh = reg.get("off_hours", {}).get("false_positive_rate")
        lines.append(f"| {model_name} | {_fmt_metric(mw)} | {_fmt_metric(pk)} | {_fmt_metric(oh)} |")

    lines.extend([
        "",
        "## 4. Multi-Seed Stability (`DS-P43-DEV-4500..4502`)",
        "",
        "| Architecture | ROC-AUC (mean ± std) | F1 (mean ± std) | Mean FPR | Mean Maintenance FPR |",
        "| --- | --- | --- | ---: | ---: |",
    ])
    for model_name, ms in payload["multi_seed_stability"].items():
        s = ms["summary"]
        lines.append(
            f"| {model_name} | {_fmt_metric(s['roc_auc_mean'])} ± {_fmt_metric(s['roc_auc_std'])} | "
            f"{_fmt_metric(s['f1_mean'])} ± {_fmt_metric(s['f1_std'])} | {_fmt_metric(s['fpr_mean'])} | {_fmt_metric(s['maintenance_fpr_mean'])} |"
        )

    lines.extend([
        "",
        "## 5. Resource Profiling",
        "",
        "> **Note**: `tracemalloc` figures measure Python-tracked heap allocations only, not total process RSS.",
        "",
        "| Architecture | Fit Time (ms) | Fit Peak Traced (MB) | Retained Traced (MB) | Inference Peak Traced (MB) | Avg Inference (ms) | Median Inference (ms) | Serialized Size (KB) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for p in payload["resource_profiling"]:
        lines.append(
            f"| {p['model_key']} | {p['fit_time_ms']:.3f} | {p['fit_peak_traced_mb']:.4f} | "
            f"{p['retained_model_traced_mb']:.4f} | {p['inference_peak_traced_mb']:.4f} | "
            f"{p['avg_inference_latency_ms']:.4f} | {p['median_inference_latency_ms']:.4f} | "
            f"{p['model_size_kb']:.2f} |"
        )

    rob = payload["robustness_and_fallbacks"]
    lines.extend([
        "",
        "## 6. Robustness & Fallback Verification",
        "",
        f"- **Unknown node_type (`quantum_router`)**: selected `{rob['unknown_node_type_fallback']['selected_scope']}:{rob['unknown_node_type_fallback']['selected_key']}` (reason: `{rob['unknown_node_type_fallback']['fallback_reason']}`)",
        f"- **Missing metadata (`None`)**: selected `{rob['missing_metadata_fallback']['selected_scope']}:{rob['missing_metadata_fallback']['selected_key']}` (reason: `{rob['missing_metadata_fallback']['fallback_reason']}`)",
        f"- **Sparse `database` node_type**: selected `{rob['sparse_database_fallback']['selected_scope']}:{rob['sparse_database_fallback']['selected_key']}` (reason: `{rob['sparse_database_fallback']['fallback_reason']}`)",
        f"- **Maintenance-to-Peak transition score delta**: `{rob['maintenance_to_peak_transition']['score_delta']:.6f}`",
        f"- **Malformed/NaN/Inf input handling**: finite score = `{rob['malformed_non_finite_handling']['finite_score']}`",
        "",
    ])
    return "\n".join(lines)


if __name__ == "__main__":
    run_phase43_research(write_outputs=True)
