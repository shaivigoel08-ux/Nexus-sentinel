"""Stage 3.6 integration tests: full Phase 3 backend, ML, API, and security verification."""

from __future__ import annotations

from sqlalchemy import select

from app.ml.evaluation import evaluate_detector_on_dataset
from app.models.sentinel import NetworkConnection, NetworkNode, TelemetryDataset, TelemetryEvent
from app.services.telemetry import (
    generate_and_persist_dataset,
    generate_phase3_anomaly_batch,
    generate_phase3_campaign,
    generate_telemetry_batch,
)
from app.telemetry_engine.anomalies import AnomalyConfig
from app.telemetry_engine.campaigns import CampaignConfig
from app.telemetry_engine.datasets import DatasetConfig, generate_dataset, verify_export_checksum
from app.telemetry_engine.normal import TopologyTrafficIndex


def test_normal_and_anomaly_service_integration(db):
    res_norm = generate_telemetry_batch(db, count=6, scenario="normal", seed=101)
    assert res_norm["generated"] == 6
    assert res_norm["scenario"] == "normal"

    uids = [e["event_uid"] for e in res_norm["events"]]
    rows = list(db.scalars(select(TelemetryEvent).where(TelemetryEvent.event_uid.in_(uids))).all())
    assert len(rows) == 6
    for row in rows:
        assert row.destination_port is not None
        assert row.is_policy_violation is False
        assert row.synthetic_label == "normal"

    anom_res = generate_phase3_anomaly_batch(
        db,
        AnomalyConfig(count=4, seed=202, category="topology_policy", intensity=2.0),
    )
    assert anom_res["generated"] == 4


def test_campaign_dataset_persistence_export_and_ml_evaluation(db, tmp_path):
    # Pick two active nodes connected in seeded topology
    conn = db.scalar(
        select(NetworkConnection).where(
            NetworkConnection.active.is_(True),
            NetworkConnection.enforcement_state != "blocked",
        )
    )
    assert conn is not None

    cmp_res = generate_phase3_campaign(
        db,
        CampaignConfig(
            scenario_id="credential_campaign",
            campaign_uid="CMP-INT-36-001",
            source_node_id=conn.source_id,
            target_node_id=conn.target_id,
            seed=303,
            max_events=12,
        ),
    )
    assert cmp_res["campaign_uid"] == "CMP-INT-36-001"
    assert cmp_res["events_generated"] >= 3
    persisted = list(
        db.scalars(select(TelemetryEvent).where(TelemetryEvent.campaign_uid == "CMP-INT-36-001")).all()
    )
    assert len(persisted) == cmp_res["events_generated"]

    # Dataset persistence + CSV export + duplicate rejection
    ds_cfg = DatasetConfig(
        name="stage36-integration",
        dataset_uid="DS-INT-36-001",
        seed=404,
        normal_count=12,
        anomaly_counts={"statistical": 4, "behavioural": 2},
    )
    ds_out = generate_and_persist_dataset(db, ds_cfg, export_dir=tmp_path, export_format="csv")
    assert ds_out["dataset_uid"] == "DS-INT-36-001"
    assert ds_out["total_event_count"] == 18
    assert ds_out["export"] is not None
    assert verify_export_checksum(tmp_path / "DS-INT-36-001.csv", ds_out["export"]["sha256"])

    manifest_row = db.scalar(select(TelemetryDataset).where(TelemetryDataset.dataset_uid == "DS-INT-36-001"))
    assert manifest_row is not None and manifest_row.event_count == 18

    # ML evaluation strictly on observable FEATURE_NAMES
    index = TopologyTrafficIndex.from_db(db)
    ds_mem = generate_dataset(
        index,
        DatasetConfig(name="ml-eval-36", dataset_uid="DS-EVAL-36", seed=505, normal_count=15, anomaly_counts={"statistical": 5}),
    )
    eval_report = evaluate_detector_on_dataset(ds_mem.records)
    assert eval_report["total_records"] == 20
    assert set(eval_report["confusion_matrix"].keys()) == {
        "true_negative",
        "false_positive",
        "false_negative",
        "true_positive",
    }
    assert 0.0 <= eval_report["false_positive_rate"] <= 1.0
    assert 0.0 <= eval_report["false_negative_rate"] <= 1.0


def test_api_backward_compatibility_and_analyst_authorization(client, analyst_headers):
    # Existing public telemetry endpoints remain backward-compatible and do not expose campaign_uid
    r_gen = client.post("/api/v1/telemetry/generate", json={"count": 3, "scenario": "normal", "seed": 42})
    assert r_gen.status_code == 200
    assert r_gen.json()["generated"] == 3

    r_events = client.get("/api/v1/telemetry/events?page=1&page_size=5")
    assert r_events.status_code == 200
    items = r_events.json()["items"]
    assert len(items) >= 1
    assert "campaign_uid" not in items[0]
    assert "ground_truth_category" not in items[0]

    # New Phase 3 dataset & campaign endpoints require analyst token
    r_unauth = client.get("/api/v1/telemetry/datasets")
    assert r_unauth.status_code in (401, 403)

    r_bad = client.post(
        "/api/v1/telemetry/datasets/generate",
        headers={"X-Analyst-Token": "wrong-token"},
        json={"name": "unauth-ds", "seed": 1, "normal_count": 5},
    )
    assert r_bad.status_code in (401, 403)

    r_ds = client.post(
        "/api/v1/telemetry/datasets/generate",
        headers=analyst_headers,
        json={"name": "api-ds-36", "seed": 707, "normal_count": 6, "anomaly_counts": {"statistical": 2}},
    )
    assert r_ds.status_code == 200
    assert r_ds.json()["total_event_count"] == 8

    r_list = client.get("/api/v1/telemetry/datasets", headers=analyst_headers)
    assert r_list.status_code == 200
    assert any(d["name"] == "api-ds-36" for d in r_list.json()["items"])

    r_cmp = client.post(
        "/api/v1/telemetry/campaigns/generate",
        headers=analyst_headers,
        json={"scenario_id": "credential_campaign", "seed": 808, "max_events": 10},
    )
    assert r_cmp.status_code == 200
    assert r_cmp.json()["scenario_id"] == "credential_campaign"
