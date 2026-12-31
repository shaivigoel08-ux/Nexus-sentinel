"""Reproducible Phase 3 benchmark runner for IsolationForestDetector v1.0.0 (Phase 4.1)."""

from __future__ import annotations

import json
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.ml.detector import get_detector
from app.ml.evaluation import evaluate_detector_on_dataset
from app.models.sentinel import Department, NetworkConnection, NetworkNode, NetworkZone
from app.telemetry_engine.campaigns import CampaignConfig
from app.telemetry_engine.datasets import (
    DatasetConfig,
    DatasetManifest,
    GeneratedDataset,
    generate_dataset,
    validate_manifest,
)
from app.telemetry_engine.ground_truth import from_normal_event, verify_no_ml_leakage
from app.telemetry_engine.normal import NormalTrafficGenerator, TopologyTrafficIndex
from app.telemetry_engine.temporal import TemporalConfig, active_maintenance_window, ensure_utc
from app.twin.generator import seed_enterprise_twin

BENCHMARK_SEED = 4242
# Benchmark-specific NHPP rate (3.0 events/min) so every 1-hour UTC bucket (even at the 0.25
# off-hours floor) yields its full stratified target, giving exact 500 normal events across all 24 hours.
BENCHMARK_TEMPORAL_CONFIG = TemporalConfig(base_rate_per_minute=3.0)


def build_phase3_benchmark_dataset(
    seed: int = BENCHMARK_SEED,
    normal_count: int = 500,
    anomalies_per_category: int = 60,
) -> tuple[GeneratedDataset, dict[int, tuple[str, str]]]:
    """Build a deterministic 128-node twin in-memory and generate a Phase 3 benchmark dataset."""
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
                n.id: (n.node_type, (n.service_roles[0] if n.service_roles else n.node_type))
                for n in nodes
            }

            # Select reachable source/target pairs for multi-stage campaigns
            ept = next(n for n in nodes if n.node_type == "endpoint")
            srv = next(n for n in nodes if n.node_type == "server")
            db_node = next(n for n in nodes if n.node_type == "database")

            start_utc = datetime(2026, 1, 5, 0, 0, tzinfo=timezone.utc)
            end_utc = datetime(2026, 1, 6, 0, 0, tzinfo=timezone.utc)
            dataset_uid = f"DS-BENCH-{seed}"

            # Stratified 24-hour UTC normal sampling: each hour [h, h+1) runs NormalTrafficGenerator
            # so feature generation and NHPP timestamps are strictly coupled across all 24 UTC hours.
            norm_records = []
            if normal_count > 0:
                norm_gen = NormalTrafficGenerator(index, seed=seed + 1, temporal_config=BENCHMARK_TEMPORAL_CONFIG)
                base_per_hr, rem = divmod(normal_count, 24)
                seq_n = 0
                for hr in range(24):
                    bucket_target = base_per_hr + (1 if hr < rem else 0)
                    if bucket_target == 0:
                        continue
                    hr_start = start_utc + timedelta(hours=hr)
                    hr_end = hr_start + timedelta(hours=1)
                    hr_events = list(norm_gen.iter_events(count=bucket_target, start_utc=hr_start, end_utc=hr_end))
                    if len(hr_events) != bucket_target:
                        raise RuntimeError(
                            f"Hourly bucket {hr:02d}h UTC yielded {len(hr_events)} normal events, expected {bucket_target}"
                        )
                    for nev in hr_events:
                        seq_n += 1
                        norm_records.append(
                            from_normal_event(nev, event_uid=f"{dataset_uid}-N-{seq_n:05d}", dataset_uid=dataset_uid)
                        )

            cfg = DatasetConfig(
                name="phase4-1-baseline-benchmark",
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
                    CampaignConfig("credential_campaign", source_node_id=ept.id, target_node_id=srv.id, seed=seed + 10),
                    CampaignConfig("lateral_movement_campaign", source_node_id=ept.id, target_node_id=db_node.id, seed=seed + 20),
                    CampaignConfig("data_exfiltration_campaign", source_node_id=srv.id, target_node_id=db_node.id, seed=seed + 30),
                    CampaignConfig("multi_stage_apt_campaign", source_node_id=ept.id, target_node_id=db_node.id, seed=seed + 40),
                ),
                intensity=1.8,
            )
            anom_ds = generate_dataset(
                index,
                cfg,
                connections=connections,
                temporal_config=BENCHMARK_TEMPORAL_CONFIG,
            )
            combined = sorted(norm_records + anom_ds.records, key=lambda r: (r.observable.timestamp, r.observable.event_uid))
            verify_no_ml_leakage(combined)

            label_dist: dict[str, int] = {}
            cat_dist: dict[str, int] = {}
            assets: set[int] = set()
            for rec in combined:
                assets.add(rec.observable.source_node_id)
                if rec.observable.destination_node_id is not None:
                    assets.add(rec.observable.destination_node_id)
                lbl = rec.ground_truth.synthetic_label
                cat = rec.ground_truth.ground_truth_category
                label_dist[lbl] = label_dist.get(lbl, 0) + 1
                cat_dist[cat] = cat_dist.get(cat, 0) + 1

            manifest = DatasetManifest(
                dataset_uid=dataset_uid,
                name=cfg.name,
                generator_version=cfg.generator_version,
                schema_version=cfg.schema_version,
                seed=seed,
                config={
                    "normal_count": len(norm_records),
                    "sampling_strategy": "stratified_24h_utc_nhpp",
                    "anomaly_counts": dict(cfg.anomaly_counts or {}),
                    "campaign_count": anom_ds.manifest.campaign_count,
                    "intensity": cfg.intensity,
                    "start_utc": start_utc.isoformat(),
                    "end_utc": end_utc.isoformat(),
                },
                start_timestamp=min(r.observable.timestamp for r in combined),
                end_timestamp=max(r.observable.timestamp for r in combined),
                asset_selection=sorted(assets),
                normal_event_count=len(norm_records),
                anomaly_event_count=anom_ds.manifest.anomaly_event_count,
                campaign_count=anom_ds.manifest.campaign_count,
                total_event_count=len(combined),
                label_distribution=label_dist,
                category_distribution=cat_dist,
                campaign_provenance=anom_ds.manifest.campaign_provenance,
                created_at=start_utc,
            )
            validate_manifest(manifest, records=combined)
            return GeneratedDataset(manifest=manifest, records=combined), node_metadata
    finally:
        eng.dispose()


def run_phase4_baseline_benchmark(
    seed: int = BENCHMARK_SEED,
    detector=None,
) -> dict[str, Any]:
    """Run read-only evaluation of IsolationForestDetector v1.0.0 on the Phase 3 benchmark."""
    dataset, node_metadata = build_phase3_benchmark_dataset(seed=seed)
    det = detector or get_detector()
    eval_metrics = evaluate_detector_on_dataset(
        dataset.records,
        detector=det,
        node_metadata=node_metadata,
        temporal_config=BENCHMARK_TEMPORAL_CONFIG,
    )
    manifest_dict = asdict(dataset.manifest)
    manifest_dict["start_timestamp"] = dataset.manifest.start_timestamp.isoformat()
    manifest_dict["end_timestamp"] = dataset.manifest.end_timestamp.isoformat()
    manifest_dict["created_at"] = dataset.manifest.created_at.isoformat()

    norm_ts = sorted(
        ensure_utc(r.observable.timestamp)
        for r in dataset.records
        if r.ground_truth.synthetic_label == "normal"
    )
    hourly_counts = {str(h): sum(1 for t in norm_ts if t.hour == h) for h in range(24)}
    regime_counts = {"maintenance_window": 0, "peak_business_hours": 0, "off_hours": 0}
    for t in norm_ts:
        if active_maintenance_window(t, BENCHMARK_TEMPORAL_CONFIG) is not None:
            regime_counts["maintenance_window"] += 1
        elif 8 <= t.hour <= 18 and t.weekday() < 5:
            regime_counts["peak_business_hours"] += 1
        else:
            regime_counts["off_hours"] += 1

    temporal_coverage = {
        "intended_window_utc": {
            "start": dataset.manifest.config.get("start_utc"),
            "end": dataset.manifest.config.get("end_utc"),
            "hours": 24.0,
        },
        "earliest_normal_timestamp": norm_ts[0].isoformat() if norm_ts else None,
        "latest_normal_timestamp": norm_ts[-1].isoformat() if norm_ts else None,
        "actual_span_hours": round((norm_ts[-1] - norm_ts[0]).total_seconds() / 3600.0, 2) if len(norm_ts) >= 2 else 0.0,
        "normal_counts_by_utc_hour": hourly_counts,
        "normal_counts_by_regime": regime_counts,
        "is_complete_24h": all(hourly_counts[str(h)] > 0 for h in range(24)),
    }

    return {
        "benchmark_version": "4.1.0",
        "seed": seed,
        "manifest": manifest_dict,
        "temporal_coverage": temporal_coverage,
        "evaluation": eval_metrics,
    }


def write_phase4_benchmark_report(
    benchmark: dict[str, Any],
    *,
    json_path: Optional[Path] = None,
    md_path: Optional[Path] = None,
) -> tuple[Path, Path]:
    """Serialize Phase 4.1 benchmark JSON artifact and Markdown report without altering v1.0.0 model artifacts."""
    root = Path(__file__).resolve().parents[3]
    out_json = json_path or (Path(__file__).resolve().parent / "artifacts" / "phase4_baseline_benchmark.json")
    out_md = md_path or (root / "docs" / "phase4" / "PHASE_4_1_BASELINE_BENCHMARK_REPORT.md")
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_md.parent.mkdir(parents=True, exist_ok=True)

    out_json.write_text(json.dumps(benchmark, indent=2), encoding="utf-8")

    ev = benchmark["evaluation"]
    m = benchmark["manifest"]
    cm = ev["confusion_matrix"]
    cmp_det = ev["campaign_detection"]

    prevalence = round(100.0 * ev["anomalous_support"] / max(ev["total_records"], 1), 1)
    lines = [
        "# NEXUS SENTINEL - Phase 4.1 Baseline Benchmark Report",
        "",
        f"**Dataset UID**: `{m['dataset_uid']}` | **Seed**: `{benchmark['seed']}` | **Model**: `{ev['model']['model_name']}` v`{ev['model']['model_version']}`",
        "",
        "## 1. Overall Classification Metrics (Threshold = " + str(ev["threshold"]) + ")",
        "",
        f"- **Total Records**: {ev['total_records']} ({ev['normal_support']} normal and {ev['anomalous_support']} anomalous, approximately {prevalence}% anomaly prevalence)",
        f"- **Accuracy**: {ev['accuracy']:.4f} | **Precision**: {ev['precision']:.4f} | **Recall**: {ev['recall']:.4f} | **F1**: {ev['f1_score']:.4f}",
        f"- **FPR**: {ev['false_positive_rate']} | **FNR**: {ev['false_negative_rate']}",
        f"- **ROC-AUC**: {ev['roc_auc']} | **PR-AUC**: {ev['pr_auc']} ({ev['auc_status']})",
        f"- **Confusion Matrix**: TP={cm['true_positive']}, FP={cm['false_positive']}, FN={cm['false_negative']}, TN={cm['true_negative']}",
        "",
        "## 2. Recall by Anomaly Category",
        "",
        "| Category | Samples | Detected | Missed | Recall | Mean Score |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for cat, info in ev["by_anomaly_category"].items():
        lines.append(f"| {cat} | {info['samples']} | {info['detected']} | {info['missed']} | {info['recall']:.4f} | {info['mean_anomaly_score']:.4f} |")

    lines += [
        "",
        "## 3. Node-Type Performance",
        "",
        "| Node Type | Total | Normal Support | FP | FPR | Anomalous Support | Recall |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for nt, info in ev["by_node_type"].items():
        fpr_s = f"{info['fpr']:.4f}" if info["fpr"] is not None else "unavailable"
        rec_s = f"{info['recall']:.4f}" if info["recall"] is not None else "unavailable"
        lines.append(f"| {nt} | {info['total_samples']} | {info['normal_support']} | {info['false_positives']} | {fpr_s} | {info['anomalous_support']} | {rec_s} |")

    lines += [
        "",
        "## 4. Temporal / Maintenance Regime FPR (UTC)",
        "",
        "All temporal regimes use UTC (`maintenance_window`: `02:00-04:59 UTC` inclusive via `active_maintenance_window()`; `peak_business_hours`: weekdays `08:00-18:00 UTC`; `off_hours`: remaining UTC hours).",
        "",
        "| Regime | Total | Normal Support | FP | FPR | Status |",
        "|---|---:|---:|---:|---:|---|",
    ]
    for reg, info in ev["by_temporal_regime"].items():
        fpr_s = f"{info['fpr']:.4f}" if info["fpr"] is not None else "unavailable"
        lines.append(f"| {reg} | {info['total_samples']} | {info['normal_support']} | {info['false_positives']} | {fpr_s} | {info['status']} |")

    cov = benchmark.get("temporal_coverage", {})
    if cov:
        intended = cov.get("intended_window_utc", {})
        hrs = cov.get("normal_counts_by_utc_hour", {})
        compact_hrs = ", ".join(f"{int(h):02d}h:{hrs[str(h)]}" for h in range(24) if str(h) in hrs)
        lines += [
            "",
            "### Normal-Event Temporal Coverage (UTC)",
            "",
            f"- **Intended Window**: `{intended.get('start')}` to `{intended.get('end')}` ({intended.get('hours')}h)",
            f"- **Actual First Normal Timestamp**: `{cov.get('earliest_normal_timestamp')}`",
            f"- **Actual Last Normal Timestamp**: `{cov.get('latest_normal_timestamp')}`",
            f"- **Actual Normal Span**: `{cov.get('actual_span_hours')} hours`",
            f"- **Normal Counts by UTC Hour**: {compact_hrs}",
        ]
        if not cov.get("is_complete_24h", False):
            lines.append("- **Coverage Warning**: Not all 24 UTC hours contain normal samples.")

    lines += [
        "",
        "## 5. Campaign Detection & Latency",
        "",
        f"- **Campaign Detection Rate** (fraction of campaigns with >= 1 flagged event): {cmp_det['campaign_detection_rate']} ({cmp_det['detected_campaigns']}/{cmp_det['total_campaigns']})",
        f"- **Mean Events to First Detection**: {cmp_det['mean_events_to_first_detection']}",
        f"- **Mean Seconds to First Detection**: {cmp_det['mean_seconds_to_first_detection']}",
        f"- **Latency Definition**: {cmp_det['latency_definition']}",
        "",
        "### Campaign Stage Recall",
        "",
        "| Stage | Samples | Detected | Recall | Mean Score |",
        "|---|---:|---:|---:|---:|",
    ]
    for stg, s_info in cmp_det.get("by_stage", {}).items():
        lines.append(f"| {stg} | {s_info['samples']} | {s_info['detected']} | {s_info['recall']:.4f} | {s_info['mean_anomaly_score']:.4f} |")

    lines += [
        "",
        "## 6. Threshold Sweep",
        "",
        "| Threshold | Precision | Recall | F1 | FPR |",
        "|---:|---:|---:|---:|---:|",
    ]
    for row in ev["threshold_sweep"]:
        lines.append(f"| {row['threshold']:.2f} | {row['precision']:.4f} | {row['recall']:.4f} | {row['f1_score']:.4f} | {row['fpr']:.4f} |")

    lines += [
        "",
        "## 7. Error Analysis & Limitations",
        "",
        f"- **False-Positive Lead Features**: {ev['error_analysis']['false_positive_lead_features']}",
        "- **Limitation**: This benchmark is synthetic and its precision and PR-AUC are not estimates of real-world operational performance. `IsolationForestDetector v1.0.0` was trained on Phase 1 stationary Gaussian data (`ml/dataset.py`), not Phase 3 telemetry.",
        "- **Reproduce**: `cd backend && python -m app.ml.benchmark`",
        "",
    ]
    out_md.write_text("\n".join(lines), encoding="utf-8")
    return out_json, out_md


if __name__ == "__main__":
    bench = run_phase4_baseline_benchmark()
    jp, mp = write_phase4_benchmark_report(bench)
    print(f"Benchmark written to {jp} and {mp}")
