"""Stage 3.4 tests: stateful multi-stage synthetic attack campaign engine."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES
from app.telemetry_engine.anomalies import AnomalyConfig, generate_anomaly_batch
from app.telemetry_engine.campaigns import (
    CAMPAIGN_DEFINITIONS,
    CampaignConfig,
    CampaignConfigError,
    CampaignDefinition,
    CampaignGenerator,
    CampaignStage,
    CampaignState,
    generate_campaign_batch,
)
from app.telemetry_engine.normal import TopologyTrafficIndex, generate_normal_batch
from app.telemetry_engine.validation import assert_no_ground_truth_leakage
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


def test_campaign_definitions_and_validation():
    assert set(CAMPAIGN_DEFINITIONS.keys()) >= {
        "credential_campaign",
        "lateral_movement_campaign",
        "data_exfiltration_campaign",
        "multi_stage_apt_campaign",
    }
    for defn in CAMPAIGN_DEFINITIONS.values():
        defn.validate()

    with pytest.raises(CampaignConfigError):
        CampaignDefinition("empty", "Empty", "No stages", stages=()).validate()
    with pytest.raises(CampaignConfigError):
        CampaignStage("bad_stage", "x", 1, 2, 0, 10, "statistical", "cat", "low").validate()
    with pytest.raises(CampaignConfigError):
        CampaignConfig(scenario_id="nonexistent").validate()
    with pytest.raises(CampaignConfigError):
        CampaignConfig(max_events=501).validate()


def test_campaign_state_transitions_stage_order_and_monotonicity():
    index, _, conns = _make_index()
    gen = CampaignGenerator(index, connections=conns)
    start = datetime(2026, 1, 5, 14, 0, tzinfo=timezone.utc)

    # Endpoint (1) -> Server (2) -> Database (3) is reachable via edges 101 and 102
    res = gen.generate_campaign(
        CampaignConfig(
            scenario_id="multi_stage_apt_campaign",
            campaign_uid="CMP-TEST-001",
            source_node_id=1,
            target_node_id=3,
            seed=42,
            start_utc=start,
            dataset_uid="DS-34",
        )
    )
    assert res.state == CampaignState.COMPLETED
    assert res.state_history == [CampaignState.PENDING, CampaignState.RUNNING, CampaignState.COMPLETED]
    assert res.completed_stages == [
        "reconnaissance",
        "credential_access",
        "lateral_movement",
        "privilege_escalation",
        "exfiltration",
        "cleanup",
    ]
    assert res.failure_reason is None
    assert len(res.events) >= 6

    # Monotonic UTC timestamps, consistent campaign_uid, ground truth & zero ML leakage
    timestamps = [e.timestamp for e in res.events]
    assert all(timestamps[i] < timestamps[i + 1] for i in range(len(timestamps) - 1))
    assert all(e.timestamp.tzinfo == timezone.utc for e in res.events)
    assert all(e.campaign_uid == "CMP-TEST-001" for e in res.events)
    assert all(e.synthetic_label == "anomalous" and e.dataset_uid == "DS-34" for e in res.events)
    for ev in res.events:
        assert not hasattr(ev, "anomaly_score")
        assert not hasattr(ev, "confidence")
        assert_no_ground_truth_leakage(ev.features)
        for fname in FEATURE_NAMES:
            lo, hi = FEATURE_BOUNDS[fname]
            assert lo <= ev.features[fname] <= hi


def test_prohibited_blocked_and_isolated_paths_fail_explicitly():
    index, _, conns = _make_index()
    gen = CampaignGenerator(index, connections=conns)

    # Isolated node (4) must fail immediately with explicit reason
    iso_res = gen.generate_campaign(
        CampaignConfig(scenario_id="lateral_movement_campaign", source_node_id=4, target_node_id=2, seed=10)
    )
    assert iso_res.state == CampaignState.FAILED
    assert iso_res.state_history == [CampaignState.PENDING, CampaignState.RUNNING, CampaignState.FAILED]
    assert iso_res.failure_reason and "isolated" in iso_res.failure_reason.lower()
    assert iso_res.events == []

    # Cloud node (5) has only inactive/blocked paths to Server (2) / Endpoint (1);
    # lateral_movement cannot claim successful movement through blocked/nonexistent path
    blocked_res = gen.generate_campaign(
        CampaignConfig(scenario_id="lateral_movement_campaign", source_node_id=1, target_node_id=5, seed=11)
    )
    assert blocked_res.state == CampaignState.FAILED
    assert blocked_res.failure_reason is not None
    lat_events = [e for e in blocked_res.events if e.campaign_stage == "lateral_movement"]
    assert len(lat_events) == 1
    assert lat_events[0].attempted_only is True
    assert lat_events[0].is_policy_violation is True
    assert lat_events[0].path_status in ("blocked_attempt", "no_path")


def test_interrupted_campaigns_reproducibility_bounds_and_compatibility():
    index, _, conns = _make_index()
    gen = CampaignGenerator(index, connections=conns)
    start = datetime(2026, 1, 5, 14, 0, tzinfo=timezone.utc)

    # Partial campaign stopped after credential_access
    part = gen.generate_campaign(
        CampaignConfig(
            scenario_id="multi_stage_apt_campaign",
            source_node_id=1,
            target_node_id=3,
            seed=77,
            start_utc=start,
            stop_after_stage="credential_access",
        )
    )
    assert part.state == CampaignState.INTERRUPTED
    assert part.completed_stages == ["reconnaissance", "credential_access"]

    # Max events bound triggers interruption cleanly
    bounded = gen.generate_campaign(
        CampaignConfig(
            scenario_id="multi_stage_apt_campaign",
            source_node_id=1,
            target_node_id=3,
            seed=77,
            start_utc=start,
            max_events=4,
        )
    )
    assert bounded.state == CampaignState.INTERRUPTED
    assert len(bounded.events) == 4

    # Reproducibility across batch runs
    cfgs = [
        CampaignConfig(scenario_id="credential_campaign", source_node_id=1, target_node_id=2, seed=101, start_utc=start),
        CampaignConfig(scenario_id="data_exfiltration_campaign", source_node_id=1, target_node_id=3, seed=102, start_utc=start),
    ]
    b1 = generate_campaign_batch(index, cfgs, connections=conns)
    b2 = generate_campaign_batch(index, cfgs, connections=conns)
    assert b1.campaigns == b2.campaigns
    assert b1.state_counts["completed"] == 2

    # Compatibility with Stage 3.2 normal & Stage 3.3 anomaly generators
    norm = generate_normal_batch(index, count=10, seed=42)
    anom = generate_anomaly_batch(index, AnomalyConfig(count=10, seed=42), connections=conns)
    assert norm.generated_count == 10
    assert anom.generated_count == 10
