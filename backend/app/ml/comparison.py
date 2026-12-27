"""Phase 4.2 multi-model comparison, validation-only calibration, drift, and profiling."""

from __future__ import annotations

import io
import json
import math
import platform
import time
import tracemalloc
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Optional, Sequence

import joblib
import numpy as np
import scipy
import sklearn
from scipy import stats
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.ml.baselines import (
    PCAReconstructionDetector,
    RegularizedMahalanobisDetector,
    RobustMADDetector,
    ZScoreDetector,
)
from app.ml.benchmark import BENCHMARK_SEED, BENCHMARK_TEMPORAL_CONFIG, build_phase3_benchmark_dataset
from app.ml.detector import BaseAnomalyDetector, get_detector
from app.ml.evaluation import evaluate_detector_on_dataset
from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES
from app.models.sentinel import Department, NetworkConnection, NetworkNode, NetworkZone
from app.telemetry_engine.campaigns import CampaignConfig
from app.telemetry_engine.datasets import DatasetConfig, generate_dataset, split_dataset
from app.telemetry_engine.ground_truth import DatasetRecord, extract_ml_feature_dict, from_normal_event, verify_no_ml_leakage
from app.telemetry_engine.normal import NormalTrafficGenerator, TopologyTrafficIndex
from app.telemetry_engine.temporal import TemporalConfig
from app.twin.generator import seed_enterprise_twin

TARGET_FPRS: tuple[float, ...] = (0.10, 0.05, 0.02, 0.01)
DEV_TEMPORAL_CONFIG = TemporalConfig(base_rate_per_minute=4.0)


def _generate_stratified_normal_records(
    index: TopologyTrafficIndex,
    *,
    dataset_uid: str,
    seed: int,
    start_utc: datetime,
    normal_count: int,
) -> list[DatasetRecord]:
    norm_records: list[DatasetRecord] = []
    norm_gen = NormalTrafficGenerator(index, seed=seed, temporal_config=DEV_TEMPORAL_CONFIG)
    base_hr, rem = divmod(normal_count, 24)
    seq_n = 0
    for hr in range(24):
        cnt = base_hr + (1 if hr < rem else 0)
        if cnt == 0:
            continue
        hr_s = start_utc + timedelta(hours=hr)
        evs = list(norm_gen.iter_events(count=cnt, start_utc=hr_s, end_utc=hr_s + timedelta(hours=1)))
        if len(evs) != cnt:
            raise RuntimeError(f"Bucket {hr:02d}h yielded {len(evs)}, expected {cnt}")
        for nev in evs:
            seq_n += 1
            norm_records.append(from_normal_event(nev, event_uid=f"{dataset_uid}-N-{seq_n:05d}", dataset_uid=dataset_uid))
    return norm_records


def build_dev_train_val_splits(
    seed: int = 4200,
    normal_count: int = 500,
    anomalies_per_category: int = 40,
    *,
    train_ratio: float = 0.5,
    val_ratio: float = 0.5,
    test_ratio: float = 0.0,
) -> dict[str, Any]:
    """Generate a leakage-safe Phase 3 dev dataset (separate from DS-BENCH-4242) and split partitions."""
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

            ept = next(n for n in nodes if n.node_type == "endpoint")
            srv = next(n for n in nodes if n.node_type == "server")
            db_node = next(n for n in nodes if n.node_type == "database")

            start_utc = datetime(2026, 1, 4, 0, 0, tzinfo=timezone.utc)
            end_utc = datetime(2026, 1, 5, 0, 0, tzinfo=timezone.utc)
            dataset_uid = f"DS-DEV-{seed}"

            norm_records = _generate_stratified_normal_records(
                index,
                dataset_uid=dataset_uid,
                seed=seed + 1,
                start_utc=start_utc,
                normal_count=normal_count,
            )

            cfg = DatasetConfig(
                name=f"phase4-2-dev-{seed}",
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
                    CampaignConfig("credential_campaign", source_node_id=ept.id, target_node_id=srv.id, seed=seed + 10, start_utc=start_utc + timedelta(hours=14)),
                    CampaignConfig("lateral_movement_campaign", source_node_id=ept.id, target_node_id=db_node.id, seed=seed + 20, start_utc=start_utc + timedelta(hours=16)),
                    CampaignConfig("data_exfiltration_campaign", source_node_id=srv.id, target_node_id=db_node.id, seed=seed + 30, start_utc=start_utc + timedelta(hours=18)),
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
                strategy="chronological",
            )
            train_normal = [r for r in splits.train if r.ground_truth.synthetic_label == "normal"]
            val_records = list(splits.validation)
            eval_records = list(splits.test)
            if not train_normal or not val_records:
                raise RuntimeError("Dev split produced empty train_normal or validation partition")

            return {
                "dataset_uid": dataset_uid,
                "seed": seed,
                "train_normal": train_normal,
                "validation": val_records,
                "evaluation": eval_records,
                "total_records": len(combined),
            }
    finally:
        eng.dispose()


def build_independent_shift_baseline(seed: int = 4300, normal_count: int = 240) -> list[dict[str, float]]:
    """Generate independent normal records for synthetic distribution-shift experiments (never DS-BENCH-4242)."""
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
            start_utc = datetime(2026, 1, 3, 0, 0, tzinfo=timezone.utc)
            recs = _generate_stratified_normal_records(
                index,
                dataset_uid=f"DS-SHIFT-{seed}",
                seed=seed,
                start_utc=start_utc,
                normal_count=normal_count,
            )
            return [extract_ml_feature_dict(r) for r in recs]
    finally:
        eng.dispose()


def _wilson_ci(successes: int, total: int, z: float = 1.959963984540054) -> tuple[float, float]:
    """Wilson score 95% binomial confidence interval for observed FPR."""
    if total <= 0:
        return 0.0, 1.0
    p = successes / total
    denom = 1.0 + (z * z) / total
    center = (p + (z * z) / (2.0 * total)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * total)) / total)) / denom
    return max(0.0, round(center - half, 4)), min(1.0, round(center + half, 4))


def calibrate_threshold_for_target_fpr(
    scores: Sequence[float],
    y_true: Sequence[int],
    target_fpr: float,
) -> dict[str, Any]:
    """Select an operating threshold on validation observations only with Wilson 95% CI.

    Distinguishes threshold feasibility (within [0, 1] vs. 1.0001 no-alert sentinel) from
    statistical reliability (requires feasible threshold, n_norm >= 100, and n_norm * target_fpr >= 5).
    """
    if not (0.0 < target_fpr < 1.0):
        raise ValueError("target_fpr must be in (0, 1)")
    s_arr = np.asarray(scores, dtype=float)
    y_arr = np.asarray(y_true, dtype=int)
    norm_scores = np.sort(s_arr[y_arr == 0])
    anom_scores = s_arr[y_arr == 1]

    n_norm = len(norm_scores)
    if n_norm == 0:
        return {
            "target_fpr": target_fpr,
            "threshold": None,
            "feasible": False,
            "is_no_alert_sentinel": False,
            "normal_support": 0,
            "false_positives": 0,
            "achieved_val_fpr": None,
            "fpr_ci_95": None,
            "confidence_level": 0.95,
            "achieved_val_recall": None,
            "statistically_reliable": False,
            "status": "unavailable (no normal validation samples)",
        }

    unique_norm = np.unique(norm_scores)
    chosen_th = float(unique_norm[-1]) + 1e-4
    for cand in unique_norm:
        cand_f = float(cand)
        if float(np.mean(norm_scores >= cand_f)) <= target_fpr + 1e-12:
            chosen_th = cand_f
            break

    is_sentinel = chosen_th > 1.0
    feasible = not is_sentinel
    fp_count = int(np.sum(norm_scores >= chosen_th))
    achieved_fpr = round(fp_count / n_norm, 4)
    ci_low, ci_high = _wilson_ci(fp_count, n_norm)
    achieved_recall = round(float(np.mean(anom_scores >= chosen_th)), 4) if len(anom_scores) > 0 else None

    expected_fp = n_norm * target_fpr
    statistically_reliable = feasible and n_norm >= 100 and expected_fp >= 5.0
    if is_sentinel:
        note = "no-alert sentinel (>1.0); score ties/saturation prevent achieving target FPR within [0, 1]"
    elif not statistically_reliable:
        note = f"feasible but low statistical power (n_norm={n_norm}, expected_fp={expected_fp:.2f} < 5.0)"
    else:
        note = "feasible and statistically supported"

    return {
        "target_fpr": target_fpr,
        "threshold": round(chosen_th, 4),
        "feasible": feasible,
        "is_no_alert_sentinel": is_sentinel,
        "normal_support": n_norm,
        "false_positives": fp_count,
        "achieved_val_fpr": achieved_fpr,
        "fpr_ci_95": [ci_low, ci_high],
        "confidence_level": 0.95,
        "anomalous_support": int(len(anom_scores)),
        "achieved_val_recall": achieved_recall,
        "statistically_reliable": statistically_reliable,
        "status": note,
    }


def compute_feature_drift(
    reference_rows: Sequence[Mapping[str, Any]],
    target_rows: Sequence[Mapping[str, Any]],
    *,
    bins: int = 10,
) -> dict[str, Any]:
    """Compute observable-only PSI and 2-sample KS drift statistics (no ground-truth labels)."""
    if not reference_rows or not target_rows:
        raise ValueError("reference_rows and target_rows must be non-empty")

    per_feature: dict[str, dict[str, Any]] = {}
    max_psi = 0.0
    drifted_features: list[str] = []
    for fname in FEATURE_NAMES:
        ref_vals = np.array([float(r[fname]) for r in reference_rows], dtype=float)
        tgt_vals = np.array([float(r[fname]) for r in target_rows], dtype=float)

        ks_stat, ks_p = stats.ks_2samp(ref_vals, tgt_vals)
        quantiles = np.linspace(0.0, 1.0, bins + 1)
        edges = np.unique(np.quantile(ref_vals, quantiles))
        if len(edges) < 2:
            psi = 0.0
        else:
            edges[0] = -np.inf
            edges[-1] = np.inf
            ref_hist, _ = np.histogram(ref_vals, bins=edges)
            tgt_hist, _ = np.histogram(tgt_vals, bins=edges)
            ref_pct = np.maximum(ref_hist / max(len(ref_vals), 1), 1e-4)
            tgt_pct = np.maximum(tgt_hist / max(len(tgt_vals), 1), 1e-4)
            psi = float(np.sum((tgt_pct - ref_pct) * np.log(tgt_pct / ref_pct)))

        max_psi = max(max_psi, psi)
        if psi >= 0.2 or ks_p < 0.01:
            drifted_features.append(fname)
        per_feature[fname] = {
            "psi": round(psi, 4),
            "ks_statistic": round(float(ks_stat), 4),
            "ks_p_value": round(float(ks_p), 6),
        }

    return {
        "note": "Observable feature distribution drift only; drift does not automatically indicate an attack.",
        "reference_samples": len(reference_rows),
        "target_samples": len(target_rows),
        "max_psi": round(max_psi, 4),
        "drifted_features": drifted_features,
        "per_feature": per_feature,
    }


def profile_detector(
    name: str,
    factory: Callable[[], BaseAnomalyDetector] | None,
    train_rows: list[Mapping[str, Any]],
    eval_rows: Sequence[Mapping[str, Any]],
    *,
    frozen_detector: BaseAnomalyDetector | None = None,
) -> tuple[BaseAnomalyDetector, dict[str, Any]]:
    """Measure separated fit peak, retained model, and inference tracemalloc allocations + latency."""
    if frozen_detector is not None:
        det = frozen_detector
        train_ms: Optional[float] = None
        fit_peak_kb: Optional[float] = None
        retained_kb: Optional[float] = None
    else:
        assert factory is not None
        det = factory()
        tracemalloc.start()
        t0 = time.perf_counter()
        det.fit(train_rows)
        train_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        curr_b, peak_b = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        fit_peak_kb = round(peak_b / 1024.0, 2)
        retained_kb = round(curr_b / 1024.0, 2)

    sample_pool = list(eval_rows[:200])
    for row in sample_pool[:5]:
        det.evaluate(row)

    latencies_ms: list[float] = []
    tracemalloc.start()
    for row in sample_pool:
        t_s = time.perf_counter()
        det.evaluate(row)
        latencies_ms.append((time.perf_counter() - t_s) * 1000.0)
    _, inf_peak_b = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    buf = io.BytesIO()
    joblib.dump(det, buf)
    serialized_bytes = buf.tell()

    stored_vectors = getattr(det, "training_samples", 0) if name == "IsolationForest-v1.0.0" else 0
    return det, {
        "train_time_ms": train_ms,
        "fit_peak_traced_kb": fit_peak_kb,
        "retained_model_traced_kb": retained_kb,
        "inference_peak_traced_kb": round(inf_peak_b / 1024.0, 2),
        "median_inference_ms": round(float(np.median(latencies_ms)), 4),
        "p95_inference_ms": round(float(np.percentile(latencies_ms, 95)), 4),
        "serialized_size_bytes": int(serialized_bytes),
        "stored_vectors_count": int(stored_vectors),
        "memory_note": "tracemalloc measures Python-tracked heap allocations only, not total OS process RSS.",
    }


def _build_candidate_factories() -> dict[str, Callable[[], BaseAnomalyDetector]]:
    return {
        "RobustMAD": lambda: RobustMADDetector(aggregation="max"),
        "RegularizedMahalanobis": lambda: RegularizedMahalanobisDetector(regularization=1e-4),
        "PCAReconstruction": lambda: PCAReconstructionDetector(n_components=5, random_state=42),
        "ZScore": lambda: ZScoreDetector(aggregation="max"),
    }


def run_phase4_2_experiments(
    dev_seed: int = 4200,
    bench_seed: int = BENCHMARK_SEED,
) -> dict[str, Any]:
    """Execute the corrected Phase 4.2 experiments with strict DS-BENCH-4242 isolation."""
    dev = build_dev_train_val_splits(seed=dev_seed)
    train_rows = [extract_ml_feature_dict(r) for r in dev["train_normal"]]
    val_records: list[DatasetRecord] = dev["validation"]
    val_rows = [extract_ml_feature_dict(r) for r in val_records]
    y_val = [0 if r.ground_truth.synthetic_label == "normal" else 1 for r in val_records]

    frozen_iforest = get_detector()
    factories = _build_candidate_factories()

    detectors: dict[str, BaseAnomalyDetector] = {}
    profiles: dict[str, dict[str, Any]] = {}
    calibrations: dict[str, dict[str, Any]] = {}

    # 1. Fit candidates on DS-DEV-4200 train_normal, calibrate on DS-DEV-4200 validation ONLY
    all_specs: list[tuple[str, Optional[Callable[[], BaseAnomalyDetector]], Optional[BaseAnomalyDetector]]] = [
        ("IsolationForest-v1.0.0", None, frozen_iforest),
        *[(name, fn, None) for name, fn in factories.items()],
    ]
    for name, fn, frozen_det in all_specs:
        det, prof = profile_detector(name, fn, train_rows, val_rows, frozen_detector=frozen_det)
        detectors[name] = det
        profiles[name] = prof

        val_scores = [det.evaluate(row).anomaly_score for row in val_rows]
        calibrations[name] = {
            f"{int(tfpr * 100)}pct": calibrate_threshold_for_target_fpr(val_scores, y_val, tfpr)
            for tfpr in TARGET_FPRS
        }

    # 2. Independent multi-seed stability (seeds 4200, 4201, 4202) — NEVER uses DS-BENCH-4242!
    stability_seeds = (dev_seed, dev_seed + 1, dev_seed + 2)
    stability: dict[str, dict[str, Any]] = {
        name: {"roc_aucs": [], "pr_aucs": [], "f1_at_cal5": [], "eval_dataset_uids": []}
        for name in factories
    }
    for s in stability_seeds:
        s_dev = build_dev_train_val_splits(
            seed=s,
            normal_count=500,
            anomalies_per_category=45,
            train_ratio=0.4,
            val_ratio=0.3,
            test_ratio=0.3,
        )
        s_train = [extract_ml_feature_dict(r) for r in s_dev["train_normal"]]
        s_val_rows = [extract_ml_feature_dict(r) for r in s_dev["validation"]]
        s_y_val = [0 if r.ground_truth.synthetic_label == "normal" else 1 for r in s_dev["validation"]]
        s_eval_records = s_dev["evaluation"]
        for name, fn in factories.items():
            d = fn().fit(s_train)
            v_scores = [d.evaluate(r).anomaly_score for r in s_val_rows]
            th5 = calibrate_threshold_for_target_fpr(v_scores, s_y_val, 0.05)["threshold"]
            ev = evaluate_detector_on_dataset(s_eval_records, detector=d, threshold=th5, temporal_config=BENCHMARK_TEMPORAL_CONFIG)
            stability[name]["roc_aucs"].append(ev["roc_auc"])
            stability[name]["pr_aucs"].append(ev["pr_auc"])
            stability[name]["f1_at_cal5"].append(ev["f1_score"])
            stability[name]["eval_dataset_uids"].append(f"{s_dev['dataset_uid']}:eval")

    stability_summary: dict[str, dict[str, Any]] = {}
    for name, vals in stability.items():
        stability_summary[name] = {
            "eval_dataset_uids": vals["eval_dataset_uids"],
            "roc_auc_mean": round(float(np.mean(vals["roc_aucs"])), 4),
            "roc_auc_std": round(float(np.std(vals["roc_aucs"])), 4),
            "pr_auc_mean": round(float(np.mean(vals["pr_aucs"])), 4),
            "pr_auc_std": round(float(np.std(vals["pr_aucs"])), 4),
            "f1_cal5_mean": round(float(np.mean(vals["f1_at_cal5"])), 4),
            "f1_cal5_std": round(float(np.std(vals["f1_at_cal5"])), 4),
        }

    # 3. Synthetic distribution-shift experiments using independent DS-SHIFT-4300 (never DS-BENCH-4242!)
    shift_source_uid = "DS-SHIFT-4300"
    base_shift_rows = build_independent_shift_baseline(seed=4300, normal_count=240)
    shift_specs = {
        "traffic_volume_plus_50pct": ("traffic_bytes", 1.5, 0.0),
        "connection_freq_plus_50pct": ("connection_frequency", 1.5, 0.0),
        "cpu_plus_20pct": ("cpu_utilization", 1.0, 20.0),
        "memory_plus_20pct": ("memory_utilization", 1.0, 20.0),
        "packet_loss_plus_2pct": ("packet_loss_pct", 1.0, 2.0),
        "bytes_out_ratio_plus_0_15": ("bytes_out_ratio", 1.0, 0.15),
    }
    distribution_shifts: dict[str, Any] = {}
    for shift_name, (col, mult, add) in shift_specs.items():
        shifted_rows = []
        lo, hi = FEATURE_BOUNDS[col]
        for row in base_shift_rows:
            copy_row = dict(row)
            copy_row[col] = float(np.clip(copy_row[col] * mult + add, lo, hi))
            shifted_rows.append(copy_row)
        drift_stats = compute_feature_drift(train_rows, shifted_rows)
        fpr_by_det = {}
        for name, det in detectors.items():
            th = calibrations[name]["5pct"]["threshold"]
            if th is None:
                fpr_by_det[name] = None
            else:
                fpr_by_det[name] = round(float(np.mean([det.evaluate(r, threshold=th).is_anomaly for r in shifted_rows])), 4)
        distribution_shifts[shift_name] = {
            "source_dataset_uid": shift_source_uid,
            "max_psi": drift_stats["max_psi"],
            "drifted_features": drift_stats["drifted_features"],
            "per_feature": drift_stats["per_feature"],
            "fpr_at_cal5": fpr_by_det,
        }

    # 4. Malformed & extreme telemetry robustness
    malformed_cases: dict[str, dict[str, Any]] = {
        "missing_fields": {"traffic_bytes": 1000.0},
        "nan_value": {**train_rows[0], "cpu_utilization": float("nan")},
        "pos_inf": {**train_rows[0], "traffic_bytes": float("inf")},
        "neg_inf": {**train_rows[0], "memory_utilization": float("-inf")},
        "extreme_valid_bounds": {name: FEATURE_BOUNDS[name][1] for name in FEATURE_NAMES},
    }
    malformed_results: dict[str, dict[str, Any]] = {}
    for case_name, payload in malformed_cases.items():
        malformed_results[case_name] = {}
        for name, det in detectors.items():
            res = det.evaluate(payload)
            malformed_results[case_name][name] = {
                "score": res.anomaly_score,
                "finite": math.isfinite(res.anomaly_score),
                "in_bounds": 0.0 <= res.anomaly_score <= 1.0,
            }

    # 5. Final Held-Out Evaluation on frozen DS-BENCH-4242 ONLY AFTER all candidates & thresholds are frozen
    test_ds, node_metadata = build_phase3_benchmark_dataset(seed=bench_seed)
    test_records = test_ds.records
    test_results_default: dict[str, dict[str, Any]] = {}
    test_results_calibrated_5pct: dict[str, dict[str, Any]] = {}
    for name, det in detectors.items():
        test_results_default[name] = evaluate_detector_on_dataset(
            test_records,
            detector=det,
            threshold=0.35,
            node_metadata=node_metadata,
            temporal_config=BENCHMARK_TEMPORAL_CONFIG,
        )
        cal_5 = calibrations[name]["5pct"]["threshold"]
        test_results_calibrated_5pct[name] = evaluate_detector_on_dataset(
            test_records,
            detector=det,
            threshold=cal_5,
            node_metadata=node_metadata,
            temporal_config=BENCHMARK_TEMPORAL_CONFIG,
        )

    return {
        "experiment_version": "4.2.1",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "environment": {
            "python": platform.python_version(),
            "scikit_learn": sklearn.__version__,
            "numpy": np.__version__,
            "scipy": scipy.__version__,
            "joblib": joblib.__version__,
        },
        "datasets": {
            "dev_uid": dev["dataset_uid"],
            "dev_seed": dev_seed,
            "train_normal_count": len(train_rows),
            "validation_count": len(val_records),
            "shift_source_uid": shift_source_uid,
            "test_uid": test_ds.manifest.dataset_uid,
            "test_seed": bench_seed,
            "test_count": len(test_records),
        },
        "calibrations": calibrations,
        "test_default_035": test_results_default,
        "test_calibrated_5pct": test_results_calibrated_5pct,
        "multi_seed_stability": stability_summary,
        "distribution_shifts": distribution_shifts,
        "malformed_telemetry": malformed_results,
        "resource_profiles": profiles,
    }


def write_phase4_2_report(
    results: dict[str, Any],
    *,
    json_path: Optional[Path] = None,
    md_path: Optional[Path] = None,
) -> tuple[Path, Path]:
    """Write Phase 4.2 JSON experiment artifact and Markdown research report."""
    root = Path(__file__).resolve().parents[3]
    out_json = json_path or (Path(__file__).resolve().parent / "artifacts" / "phase4_2_model_comparison.json")
    out_md = md_path or (root / "docs" / "phase4" / "PHASE_4_2_MODEL_COMPARISON_REPORT.md")
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_md.parent.mkdir(parents=True, exist_ok=True)

    out_json.write_text(json.dumps(results, indent=2), encoding="utf-8")

    ds = results["datasets"]
    cal = results["calibrations"]
    t_cal5 = results["test_calibrated_5pct"]
    t_def = results["test_default_035"]
    prof = results["resource_profiles"]
    stab = results["multi_seed_stability"]

    lines = [
        "# NEXUS SENTINEL - Phase 4.2 Model Comparison & Calibration Report",
        "",
        f"- **Experiment Version**: `{results['experiment_version']}` (supersedes earlier unisolated Phase 4.2 prototype run)",
        f"- **Generated**: `{results['generated_at']}`",
        f"- **Dev Train/Val**: `{ds['dev_uid']}` (train normal={ds['train_normal_count']}, val={ds['validation_count']}, seed={ds['dev_seed']})",
        f"- **Shift Source**: `{ds['shift_source_uid']}` (independent synthetic normal records; never uses `{ds['test_uid']}`)",
        f"- **Held-Out Test**: `{ds['test_uid']}` (total={ds['test_count']}, seed={ds['test_seed']}, evaluated once after all candidates & thresholds were frozen)",
        "",
        "## 1. Held-Out Test Comparison at Validation-Calibrated 5% FPR Threshold",
        "",
        "| Detector | Val Th (5% FPR) | ROC-AUC | PR-AUC | Precision | Recall | F1 | Balanced Acc | Test FPR | Campaign Det Rate |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for name, ev in t_cal5.items():
        th5 = cal[name]["5pct"]["threshold"]
        cmp_rate = ev["campaign_detection"]["campaign_detection_rate"]
        lines.append(
            f"| {name} | {th5:.4f} | {ev['roc_auc']:.4f} | {ev['pr_auc']:.4f} | "
            f"{ev['precision']:.4f} | {ev['recall']:.4f} | {ev['f1_score']:.4f} | "
            f"{ev['balanced_accuracy']:.4f} | {ev['false_positive_rate']:.4f} | {cmp_rate:.4f} |"
        )

    lines += [
        "",
        "## 2. Held-Out Test Comparison at Default Compatibility Threshold (0.35)",
        "",
        "| Detector | Precision | Recall | F1 | Test FPR |",
        "|---|---:|---:|---:|---:|",
    ]
    for name, ev in t_def.items():
        lines.append(
            f"| {name} | {ev['precision']:.4f} | {ev['recall']:.4f} | {ev['f1_score']:.4f} | {ev['false_positive_rate']:.4f} |"
        )

    lines += [
        "",
        "## 3. Validation-Only Calibration Operating Points (with Wilson 95% CI)",
        "",
        "Statistical reliability requires a feasible threshold (`<= 1.0`), `n_norm >= 100`, and `n_norm * target_fpr >= 5`. Targets with `< 5` expected false positives (e.g., 2% and 1% at `n_norm=228`) are marked `statistically_reliable=False`.",
        "",
        "| Detector | 10% FPR (Th / FPR / 95% CI / Rel) | 5% FPR (Th / FPR / 95% CI / Rel) | 2% FPR (Th / FPR / 95% CI / Rel) | 1% FPR (Th / FPR / 95% CI / Rel) |",
        "|---|---|---|---|---|",
    ]
    for name, c in cal.items():
        cells = []
        for k in ("10pct", "5pct", "2pct", "1pct"):
            e = c[k]
            cells.append(f"{e['threshold']} / {e['achieved_val_fpr']} / {e['fpr_ci_95']} / {e['statistically_reliable']}")
        lines.append(f"| {name} | {' | '.join(cells)} |")

    lines += [
        "",
        "## 4. Independent Multi-Seed Stability (Seeds 4200, 4201, 4202; Independent Eval Partitions)",
        "",
        "| Detector | Eval Partitions | ROC-AUC (mean +/- std) | PR-AUC (mean +/- std) | F1@5%FPR (mean +/- std) |",
        "|---|---|---:|---:|---:|",
    ]
    for name, s in stab.items():
        lines.append(
            f"| {name} | {', '.join(s['eval_dataset_uids'])} | {s['roc_auc_mean']:.4f} +/- {s['roc_auc_std']:.4f} | "
            f"{s['pr_auc_mean']:.4f} +/- {s['pr_auc_std']:.4f} | {s['f1_cal5_mean']:.4f} +/- {s['f1_cal5_std']:.4f} |"
        )

    lines += [
        "",
        "## 5. Separated Resource & Latency Profiling",
        "",
        "`tracemalloc` measures Python-tracked heap allocations only, not total OS process RSS.",
        "",
        "| Detector | Train (ms) | Fit Peak (KB) | Retained (KB) | Inf Peak (KB) | Median Inf (ms) | p95 Inf (ms) | Serialized (bytes) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for name, p in prof.items():
        tr = f"{p['train_time_ms']:.3f}" if p["train_time_ms"] is not None else "frozen"
        fp = f"{p['fit_peak_traced_kb']:.2f}" if p["fit_peak_traced_kb"] is not None else "frozen"
        rk = f"{p['retained_model_traced_kb']:.2f}" if p["retained_model_traced_kb"] is not None else "frozen"
        lines.append(
            f"| {name} | {tr} | {fp} | {rk} | {p['inference_peak_traced_kb']:.2f} | "
            f"{p['median_inference_ms']:.4f} | {p['p95_inference_ms']:.4f} | {p['serialized_size_bytes']} |"
        )

    lines += [
        "",
        "## 6. Temporal Regime FPR at 5% Calibrated Threshold",
        "",
        "| Detector | maintenance_window FPR | peak_business_hours FPR | off_hours FPR |",
        "|---|---:|---:|---:|",
    ]
    for name, ev in t_cal5.items():
        reg = ev["by_temporal_regime"]
        lines.append(
            f"| {name} | {reg['maintenance_window']['fpr']:.4f} | {reg['peak_business_hours']['fpr']:.4f} | {reg['off_hours']['fpr']:.4f} |"
        )

    lines += [
        "",
        "## 7. Synthetic Distribution Shift & Drift Sensitivity (`DS-SHIFT-4300`)",
        "",
        "Controlled synthetic shifts applied to independent `DS-SHIFT-4300` normal records (distinct from natural production drift).",
        "",
        "| Shift Scenario | Max PSI | Drifted Features |",
        "|---|---:|---|",
    ]
    for sname, sinfo in results["distribution_shifts"].items():
        lines.append(f"| {sname} | {sinfo['max_psi']:.4f} | {', '.join(sinfo['drifted_features']) or 'none'} |")

    lines += [
        "",
        "## 8. Limitations & Phase 4.3 Recommendations",
        "",
        "- All results are on synthetic telemetry; synthetic precision/PR-AUC are not production accuracy guarantees.",
        "- Global models still suffer elevated `maintenance_window` FPR because they lack `node_type` / `BehaviourProfile` and UTC temporal conditioning.",
        "- **Phase 4.3 Next Step**: Evaluate profile-conditioned / `node_type`-grouped normalization using static Digital Twin metadata.",
        "- **Reproduce**: `cd backend && python -m app.ml.comparison`",
        "",
    ]
    out_md.write_text("\n".join(lines), encoding="utf-8")
    return out_json, out_md


if __name__ == "__main__":
    res = run_phase4_2_experiments()
    jp, mp = write_phase4_2_report(res)
    print(f"Phase 4.2 comparison written to {jp} and {mp}")
