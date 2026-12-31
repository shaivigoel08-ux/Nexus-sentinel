"""Phase 4.1 tests: benchmark dataset, chronological split safety, metrics, and detector immutability."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

from app.ml.benchmark import (
    build_phase3_benchmark_dataset,
    run_phase4_baseline_benchmark,
    write_phase4_benchmark_report,
)
from app.ml.detector import get_detector
from app.ml.evaluation import evaluate_detector_on_dataset
from app.telemetry_engine.campaigns import CampaignConfig
from app.telemetry_engine.datasets import DatasetConfig, generate_dataset, split_dataset
from app.telemetry_engine.ground_truth import verify_no_ml_leakage
from app.telemetry_engine.normal import TopologyTrafficIndex
from tests.test_phase3_stage32_normal_traffic import _build_sample_topology


def test_chronological_split_prevents_campaign_boundary_leakage():
    nodes, conns = _build_sample_topology()
    index = TopologyTrafficIndex(
        nodes,
        conns,
        department_codes={2: "DEPT-IAM", 3: "DEPT-OPS", 4: "DEPT-ENG", 5: "DEPT-FIN"},
        zone_codes={2: "cloud-fabric", 3: "core-services", 4: "data-vault", 5: "workforce"},
    )
    # Place a long multi-stage campaign right across the 70% chronological boundary
    ds = generate_dataset(
        index,
        DatasetConfig(
            name="chron-boundary",
            seed=99,
            start_utc=datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc),
            end_utc=datetime(2026, 1, 5, 14, 0, tzinfo=timezone.utc),
            normal_count=20,
            campaign_configs=(
                CampaignConfig(
                    scenario_id="multi_stage_apt_campaign",
                    campaign_uid="CMP-SPAN-1",
                    source_node_id=1,
                    target_node_id=3,
                    seed=101,
                    start_utc=datetime(2026, 1, 5, 13, 15, tzinfo=timezone.utc),
                ),
            ),
        ),
        connections=conns,
    )
    splits = split_dataset(ds.records, train_ratio=0.7, val_ratio=0.15, test_ratio=0.15, strategy="chronological")
    assert len(splits.train) + len(splits.validation) + len(splits.test) == len(ds.records)

    train_cmps = {r.ground_truth.campaign_uid for r in splits.train if r.ground_truth.campaign_uid}
    val_cmps = {r.ground_truth.campaign_uid for r in splits.validation if r.ground_truth.campaign_uid}
    test_cmps = {r.ground_truth.campaign_uid for r in splits.test if r.ground_truth.campaign_uid}
    assert train_cmps.isdisjoint(val_cmps)
    assert train_cmps.isdisjoint(test_cmps)
    assert val_cmps.isdisjoint(test_cmps)

    # Strict chronological ordering preserved across partitions
    if splits.train and splits.validation:
        assert max(r.observable.timestamp for r in splits.train) <= min(r.observable.timestamp for r in splits.validation)
    if splits.validation and splits.test:
        assert max(r.observable.timestamp for r in splits.validation) <= min(r.observable.timestamp for r in splits.test)


def test_chronological_split_index_zero_ending_campaign_and_small_datasets():
    nodes, conns = _build_sample_topology()
    index = TopologyTrafficIndex(
        nodes,
        conns,
        department_codes={2: "DEPT-IAM", 3: "DEPT-OPS", 4: "DEPT-ENG", 5: "DEPT-FIN"},
        zone_codes={2: "cloud-fabric", 3: "core-services", 4: "data-vault", 5: "workforce"},
    )
    # 1. Campaign starting at index 0 spanning both 40% and 70% boundaries, plus a trailing campaign ending at final record
    ds = generate_dataset(
        index,
        DatasetConfig(
            name="index0-and-tail",
            seed=303,
            start_utc=datetime(2026, 1, 5, 10, 0, tzinfo=timezone.utc),
            end_utc=datetime(2026, 1, 5, 18, 0, tzinfo=timezone.utc),
            normal_count=4,
            campaign_configs=(
                CampaignConfig(
                    scenario_id="multi_stage_apt_campaign",
                    campaign_uid="CMP-HEAD",
                    source_node_id=1,
                    target_node_id=3,
                    seed=310,
                    start_utc=datetime(2026, 1, 5, 9, 0, tzinfo=timezone.utc),
                ),
                CampaignConfig(
                    scenario_id="credential_campaign",
                    campaign_uid="CMP-TAIL",
                    source_node_id=1,
                    target_node_id=2,
                    seed=311,
                    start_utc=datetime(2026, 1, 5, 19, 0, tzinfo=timezone.utc),
                ),
            ),
        ),
        connections=conns,
    )
    assert ds.records[0].ground_truth.campaign_uid == "CMP-HEAD"
    assert ds.records[-1].ground_truth.campaign_uid == "CMP-TAIL"

    splits = split_dataset(ds.records, train_ratio=0.4, val_ratio=0.3, test_ratio=0.3, strategy="chronological")
    all_uids = [r.observable.event_uid for r in (splits.train + splits.validation + splits.test)]
    assert len(all_uids) == len(ds.records) and len(set(all_uids)) == len(ds.records)

    t_c = {r.ground_truth.campaign_uid for r in splits.train if r.ground_truth.campaign_uid}
    v_c = {r.ground_truth.campaign_uid for r in splits.validation if r.ground_truth.campaign_uid}
    te_c = {r.ground_truth.campaign_uid for r in splits.test if r.ground_truth.campaign_uid}
    assert t_c.isdisjoint(v_c) and t_c.isdisjoint(te_c) and v_c.isdisjoint(te_c)

    # Chronological ordering within and between non-empty splits
    for part in (splits.train, splits.validation, splits.test):
        ts = [r.observable.timestamp for r in part]
        assert ts == sorted(ts)
    if splits.train and splits.validation:
        assert max(r.observable.timestamp for r in splits.train) <= min(r.observable.timestamp for r in splits.validation)
    if splits.validation and splits.test:
        assert max(r.observable.timestamp for r in splits.validation) <= min(r.observable.timestamp for r in splits.test)

    # 2. Very small dataset (1 and 2 records)
    ds_tiny = generate_dataset(index, DatasetConfig(name="tiny", seed=1, normal_count=2), connections=conns)
    s_tiny = split_dataset(ds_tiny.records, strategy="chronological")
    assert len(s_tiny.train) + len(s_tiny.validation) + len(s_tiny.test) == 2
    s_one = split_dataset(ds_tiny.records[:1], strategy="chronological")
    assert len(s_one.train) + len(s_one.validation) + len(s_one.test) == 1


def test_chronological_split_overlapping_and_nested_campaigns():
    nodes, conns = _build_sample_topology()
    index = TopologyTrafficIndex(
        nodes,
        conns,
        department_codes={2: "DEPT-IAM", 3: "DEPT-OPS", 4: "DEPT-ENG", 5: "DEPT-FIN"},
        zone_codes={2: "cloud-fabric", 3: "core-services", 4: "data-vault", 5: "workforce"},
    )
    # Three overlapping & nested campaigns spanning cut boundaries
    ds = generate_dataset(
        index,
        DatasetConfig(
            name="overlap-nested",
            seed=123,
            start_utc=datetime(2026, 1, 5, 10, 0, tzinfo=timezone.utc),
            end_utc=datetime(2026, 1, 5, 16, 0, tzinfo=timezone.utc),
            normal_count=30,
            campaign_configs=(
                CampaignConfig(
                    scenario_id="multi_stage_apt_campaign",
                    campaign_uid="CMP-OUTER",
                    source_node_id=1,
                    target_node_id=3,
                    seed=201,
                    start_utc=datetime(2026, 1, 5, 11, 30, tzinfo=timezone.utc),
                ),
                CampaignConfig(
                    scenario_id="credential_campaign",
                    campaign_uid="CMP-NESTED",
                    source_node_id=1,
                    target_node_id=2,
                    seed=202,
                    start_utc=datetime(2026, 1, 5, 11, 32, tzinfo=timezone.utc),
                ),
                CampaignConfig(
                    scenario_id="data_exfiltration_campaign",
                    campaign_uid="CMP-OVERLAP",
                    source_node_id=1,
                    target_node_id=3,
                    seed=203,
                    start_utc=datetime(2026, 1, 5, 11, 34, tzinfo=timezone.utc),
                ),
            ),
        ),
        connections=conns,
    )
    splits = split_dataset(ds.records, train_ratio=0.6, val_ratio=0.2, test_ratio=0.2, strategy="chronological")
    all_uids = [r.observable.event_uid for r in (splits.train + splits.validation + splits.test)]
    assert len(all_uids) == len(ds.records)
    assert len(set(all_uids)) == len(ds.records)

    t_c = {r.ground_truth.campaign_uid for r in splits.train if r.ground_truth.campaign_uid}
    v_c = {r.ground_truth.campaign_uid for r in splits.validation if r.ground_truth.campaign_uid}
    te_c = {r.ground_truth.campaign_uid for r in splits.test if r.ground_truth.campaign_uid}
    assert t_c.isdisjoint(v_c) and t_c.isdisjoint(te_c) and v_c.isdisjoint(te_c)

    if splits.train and splits.validation:
        assert max(r.observable.timestamp for r in splits.train) <= min(r.observable.timestamp for r in splits.validation)
    if splits.validation and splits.test:
        assert max(r.observable.timestamp for r in splits.validation) <= min(r.observable.timestamp for r in splits.test)


def test_single_class_and_empty_subset_graceful_handling():
    nodes, conns = _build_sample_topology()
    index = TopologyTrafficIndex(nodes, conns)
    ds_normal_only = generate_dataset(index, DatasetConfig(name="only-norm", seed=12, normal_count=15), connections=conns)

    res = evaluate_detector_on_dataset(ds_normal_only.records)
    assert res["roc_auc"] is None
    assert res["pr_auc"] is None
    assert "unavailable" in res["auc_status"]
    assert res["campaign_detection"]["campaign_detection_rate"] is None

    with pytest.raises(ValueError):
        evaluate_detector_on_dataset([])


def test_phase4_benchmark_reproducibility_metrics_and_artifact_immutability(tmp_path):
    # Snapshot persisted v1.0.0 artifact hashes before benchmark
    det = get_detector()
    assert det.threshold == 0.35
    art_dir = Path(__file__).resolve().parents[1] / "app" / "ml" / "artifacts"
    joblib_hash_before = hashlib.sha256((art_dir / "isolation_forest.joblib").read_bytes()).hexdigest()
    meta_hash_before = hashlib.sha256((art_dir / "metadata.json").read_bytes()).hexdigest()

    ds1, _ = build_phase3_benchmark_dataset(seed=4242, normal_count=100, anomalies_per_category=10)
    ds2, _ = build_phase3_benchmark_dataset(seed=4242, normal_count=100, anomalies_per_category=10)
    assert ds1 == ds2
    verify_no_ml_leakage(ds1.records)

    bench = run_phase4_baseline_benchmark(seed=4242)
    ev = bench["evaluation"]
    assert ev["roc_auc"] is not None and 0.0 <= ev["roc_auc"] <= 1.0
    assert ev["pr_auc"] is not None and 0.0 <= ev["pr_auc"] <= 1.0
    assert len(ev["threshold_sweep"]) == 5
    assert set(ev["by_anomaly_category"].keys()) >= {"statistical", "behavioural", "temporal", "topology_policy", "campaign"}
    assert set(ev["by_node_type"].keys()) == {"gateway", "cloud", "server", "database", "endpoint"}
    assert ev["campaign_detection"]["total_campaigns"] == 4
    assert ev["campaign_detection"]["mean_events_to_first_detection"] is not None

    # Every UTC temporal regime and all 24 UTC hours must have normal support
    cov = bench["temporal_coverage"]
    assert cov["is_complete_24h"] is True
    assert cov["actual_span_hours"] >= 22.0
    assert all(cov["normal_counts_by_utc_hour"][str(h)] > 0 for h in range(24))
    for reg in ("maintenance_window", "peak_business_hours", "off_hours"):
        assert ev["by_temporal_regime"][reg]["normal_support"] > 0
        assert ev["by_temporal_regime"][reg]["fpr"] is not None

    out_json, out_md = write_phase4_benchmark_report(
        bench,
        json_path=tmp_path / "bench.json",
        md_path=tmp_path / "bench.md",
    )
    assert out_json.exists() and out_md.exists()
    md_text = out_md.read_text(encoding="utf-8")
    assert "### Campaign Stage Recall" in md_text
    assert "### Normal-Event Temporal Coverage (UTC)" in md_text
    assert "500 normal and 285 anomalous" in md_text
    assert "not estimates of real-world operational performance" in md_text
    loaded = json.loads(out_json.read_text(encoding="utf-8"))
    assert loaded["manifest"]["dataset_uid"] == "DS-BENCH-4242"

    # Confirm persisted v1.0.0 artifacts were never modified
    assert hashlib.sha256((art_dir / "isolation_forest.joblib").read_bytes()).hexdigest() == joblib_hash_before
    assert hashlib.sha256((art_dir / "metadata.json").read_bytes()).hexdigest() == meta_hash_before
