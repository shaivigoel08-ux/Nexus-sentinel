"""Stage 3.5 tests: ground-truth separation, dataset manifests, splitting, and chunked export."""

from __future__ import annotations

import csv
import json
from dataclasses import replace
from datetime import datetime, timezone
from unittest.mock import patch

import pytest

from app.ml.features import FEATURE_NAMES
from app.models.sentinel import TelemetryDataset
from app.telemetry_engine.campaigns import CampaignConfig
from app.telemetry_engine.datasets import (
    EXPORT_FIELD_ORDER,
    MAX_DATASET_EVENTS,
    DatasetConfig,
    DatasetExportError,
    DatasetValidationError,
    export_dataset,
    generate_dataset,
    split_dataset,
    validate_manifest,
    verify_export_checksum,
)
from app.telemetry_engine.ground_truth import (
    extract_ml_feature_dict,
    extract_ml_feature_matrix,
    verify_no_ml_leakage,
)
from app.telemetry_engine.normal import TopologyTrafficIndex
from tests.test_phase3_stage32_normal_traffic import _build_sample_topology


def _make_index():
    nodes, conns = _build_sample_topology()
    index = TopologyTrafficIndex(
        nodes,
        conns,
        department_codes={2: "DEPT-IAM", 3: "DEPT-OPS", 4: "DEPT-ENG", 5: "DEPT-FIN"},
        zone_codes={2: "cloud-fabric", 3: "core-services", 4: "data-vault", 5: "workforce"},
    )
    return index, nodes, conns


def test_unified_dataset_manifest_proportions_and_orm_mapping():
    index, _, conns = _make_index()
    start = datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc)
    end = datetime(2026, 1, 5, 16, 0, tzinfo=timezone.utc)

    cfg = DatasetConfig(
        name="stage35-mixed",
        seed=2026,
        start_utc=start,
        end_utc=end,
        normal_count=20,
        anomaly_counts={"statistical": 4, "behavioural": 3, "temporal": 3, "topology_policy": 2},
        campaign_configs=(
            CampaignConfig(scenario_id="credential_campaign", source_node_id=1, target_node_id=2, seed=301),
            CampaignConfig(scenario_id="data_exfiltration_campaign", source_node_id=1, target_node_id=3, seed=302),
        ),
        intensity=2.0,
    )
    ds1 = generate_dataset(index, cfg, connections=conns)
    ds2 = generate_dataset(index, cfg, connections=conns)
    assert ds1 == ds2  # Full reproducibility from config

    m = ds1.manifest
    assert m.normal_event_count == 20
    assert m.anomaly_event_count == len(ds1.records) - 20
    assert m.campaign_count == 2
    assert m.total_event_count == len(ds1.records)
    assert m.label_distribution["normal"] == 20
    assert m.label_distribution["anomalous"] == m.anomaly_event_count
    assert len(m.campaign_provenance) == 2
    validate_manifest(m, records=ds1.records)

    # ORM mapping reuses existing TelemetryDataset model
    orm_row = m.to_orm_model()
    assert isinstance(orm_row, TelemetryDataset)
    assert orm_row.dataset_uid == m.dataset_uid
    assert orm_row.event_count == m.total_event_count

    # Strict ML feature isolation
    verify_no_ml_leakage(ds1.records)
    mat = extract_ml_feature_matrix(ds1.records)
    assert mat.shape == (len(ds1.records), len(FEATURE_NAMES))
    for rec in ds1.records:
        assert set(extract_ml_feature_dict(rec).keys()) == set(FEATURE_NAMES)


def test_leakage_safe_splitting_chronological_and_campaign_grouped():
    index, _, conns = _make_index()
    cfg = DatasetConfig(
        name="split-test",
        seed=88,
        normal_count=20,
        anomaly_counts={"statistical": 4},
        campaign_configs=(
            CampaignConfig(scenario_id="credential_campaign", source_node_id=1, target_node_id=2, seed=401),
            CampaignConfig(scenario_id="lateral_movement_campaign", source_node_id=1, target_node_id=3, seed=402),
            CampaignConfig(scenario_id="data_exfiltration_campaign", source_node_id=1, target_node_id=3, seed=403),
        ),
    )
    ds = generate_dataset(index, cfg, connections=conns)

    chron = split_dataset(ds.records, strategy="chronological")
    assert len(chron.train) + len(chron.validation) + len(chron.test) == len(ds.records)

    grouped = split_dataset(ds.records, strategy="campaign_grouped")
    assert len(grouped.train) + len(grouped.validation) + len(grouped.test) == len(ds.records)

    # Verify no campaign_uid appears in more than one split
    train_cmps = {r.ground_truth.campaign_uid for r in grouped.train if r.ground_truth.campaign_uid}
    val_cmps = {r.ground_truth.campaign_uid for r in grouped.validation if r.ground_truth.campaign_uid}
    test_cmps = {r.ground_truth.campaign_uid for r in grouped.test if r.ground_truth.campaign_uid}
    assert train_cmps.isdisjoint(val_cmps)
    assert train_cmps.isdisjoint(test_cmps)
    assert val_cmps.isdisjoint(test_cmps)


def test_chunked_csv_jsonl_export_checksum_and_failure_cleanup(tmp_path):
    index, _, conns = _make_index()
    cfg = DatasetConfig(
        name="export-test",
        seed=77,
        normal_count=15,
        anomaly_counts={"statistical": 5},
    )
    ds = generate_dataset(index, cfg, connections=conns)

    # JSONL chunked export (chunk_size=4)
    jsonl_path = tmp_path / "ds.jsonl"
    res_jsonl_1 = export_dataset(ds, jsonl_path, export_format="jsonl", chunk_size=4)
    res_jsonl_2 = export_dataset(ds, tmp_path / "ds2.jsonl", export_format="jsonl", chunk_size=4)
    assert res_jsonl_1.sha256 == res_jsonl_2.sha256
    assert verify_export_checksum(jsonl_path, res_jsonl_1.sha256)
    lines = jsonl_path.read_text(encoding="utf-8").splitlines()
    assert len(lines) == 20
    assert tuple(json.loads(lines[0]).keys()) == EXPORT_FIELD_ORDER

    # CSV chunked export (chunk_size=4)
    csv_path = tmp_path / "ds.csv"
    res_csv = export_dataset(ds, csv_path, export_format="csv", chunk_size=4)
    assert verify_export_checksum(csv_path, res_csv.sha256)
    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == 20
    assert tuple(rows[0].keys()) == EXPORT_FIELD_ORDER

    # Optional Parquet fails gracefully when pyarrow is absent
    with pytest.raises(DatasetExportError):
        export_dataset(ds, tmp_path / "ds.parquet", export_format="parquet")

    # Failed export cleans up temp files and leaves no corrupt final file
    fail_path = tmp_path / "failed.jsonl"
    with patch("app.telemetry_engine.datasets.os.replace", side_effect=OSError("disk full")):
        with pytest.raises(DatasetExportError):
            export_dataset(ds, fail_path, export_format="jsonl", chunk_size=5)
    assert not fail_path.exists()
    assert list(tmp_path.glob("*.tmp")) == []


def test_invalid_dataset_and_manifest_rejection():
    index, _, conns = _make_index()
    for bad_cfg in (
        DatasetConfig(name=""),
        DatasetConfig(seed=-1),
        DatasetConfig(normal_count=0, anomaly_counts={}),
        DatasetConfig(normal_count=MAX_DATASET_EVENTS + 1),
        DatasetConfig(normal_count=5, anomaly_counts={"invalid_cat": 1}),
    ):
        with pytest.raises(DatasetValidationError):
            generate_dataset(index, bad_cfg, connections=conns)

    ds = generate_dataset(index, DatasetConfig(name="valid", normal_count=5, seed=1), connections=conns)
    bad_manifest = replace(ds.manifest, total_event_count=999)
    with pytest.raises(DatasetValidationError):
        validate_manifest(bad_manifest, records=ds.records)
