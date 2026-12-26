"""Stage 3.3 tests: topology-aware, profile-relative anomaly generation engine."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES
from app.telemetry_engine.anomalies import (
    ANOMALY_CATEGORIES,
    SEVERITY_LEVELS,
    AnomalyConfig,
    AnomalyConfigError,
    GeneratedAnomalyEvent,
    generate_anomaly_batch,
)
from app.telemetry_engine.normal import TopologyTrafficIndex, generate_normal_batch
from app.telemetry_engine.temporal import TemporalConfig, active_maintenance_window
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


def test_four_anomaly_categories_and_ground_truth_metadata():
    index, _, conns = _make_index()
    start = datetime(2026, 1, 5, 0, 0, tzinfo=timezone.utc)
    end = datetime(2026, 1, 5, 23, 59, tzinfo=timezone.utc)
    t_cfg = TemporalConfig()

    # A. Statistical
    stat_res = generate_anomaly_batch(
        index,
        AnomalyConfig(count=15, seed=11, category="statistical", target_node_ids=(1,), intensity=2.5, start_utc=start, end_utc=end),
        connections=conns,
        temporal_config=t_cfg,
    )
    assert stat_res.generated_count == 15
    assert all(e.anomaly_category == "statistical" for e in stat_res.events)
    assert any(e.observable_deviation_z >= 2.0 for e in stat_res.events)

    # B. Behavioural
    beh_res = generate_anomaly_batch(
        index,
        AnomalyConfig(count=12, seed=22, category="behavioural", target_node_ids=(1,), intensity=1.8, start_utc=start, end_utc=end),
        connections=conns,
        temporal_config=t_cfg,
    )
    ep_affinities = set(index.profiles[1].protocol_affinities)
    assert all(e.anomaly_category == "behavioural" for e in beh_res.events)
    assert all(e.protocol not in ep_affinities for e in beh_res.events)
    assert all(e.ground_truth_category == "behavioural_profile_deviation" for e in beh_res.events)

    # C. Temporal (must avoid maintenance windows)
    tmp_res = generate_anomaly_batch(
        index,
        AnomalyConfig(count=12, seed=33, category="temporal", target_node_ids=(1,), intensity=2.0, start_utc=start, end_utc=end),
        connections=conns,
        temporal_config=t_cfg,
    )
    assert all(e.anomaly_category == "temporal" for e in tmp_res.events)
    assert all(active_maintenance_window(e.timestamp, t_cfg) is None for e in tmp_res.events)

    # D. Topology and policy (attempted synthetic events, never normal, topology untouched)
    pol_res = generate_anomaly_batch(
        index,
        AnomalyConfig(count=12, seed=44, category="topology_policy", intensity=2.0, start_utc=start, end_utc=end),
        connections=conns,
        temporal_config=t_cfg,
    )
    assert all(e.anomaly_category == "topology_policy" for e in pol_res.events)
    assert all(e.is_policy_violation is True for e in pol_res.events)
    assert all(e.attempted_only is True for e in pol_res.events)
    assert all(e.synthetic_label == "anomalous" for e in pol_res.events)
    # Normal generator remains unaffected on the same index
    norm_res = generate_normal_batch(index, count=10, seed=42)
    assert all(e.is_policy_violation is False and e.connection_id in (101, 102) for e in norm_res.events)


def test_severity_intensity_separation_and_zero_leakage():
    index, _, conns = _make_index()
    res = generate_anomaly_batch(
        index,
        AnomalyConfig(
            count=20,
            seed=77,
            category_weights={"statistical": 0.4, "behavioural": 0.2, "temporal": 0.2, "topology_policy": 0.2},
            intensity=3.0,
            dataset_uid="DS-TEST-33",
        ),
        connections=conns,
    )
    assert res.generated_count == 20
    for ev in res.events:
        assert isinstance(ev, GeneratedAnomalyEvent)
        assert ev.ground_truth_severity in SEVERITY_LEVELS
        assert ev.generator_intensity == 3.0
        assert ev.dataset_uid == "DS-TEST-33"
        assert ev.campaign_uid is None
        assert ev.campaign_stage is None
        # Generator must not assign ML detector scores or confidence
        assert not hasattr(ev, "anomaly_score")
        assert not hasattr(ev, "confidence")
        assert set(ev.features.keys()) == set(FEATURE_NAMES)
        assert_no_ground_truth_leakage(ev.features)
        for fname in FEATURE_NAMES:
            lo, hi = FEATURE_BOUNDS[fname]
            assert lo <= ev.features[fname] <= hi


def test_anomaly_reproducibility_and_config_validation():
    index, _, conns = _make_index()
    cfg1 = AnomalyConfig(count=15, seed=555, intensity=2.2)
    cfg2 = AnomalyConfig(count=15, seed=555, intensity=2.2)
    cfg3 = AnomalyConfig(count=15, seed=556, intensity=2.2)

    r1 = generate_anomaly_batch(index, cfg1, connections=conns)
    r2 = generate_anomaly_batch(index, cfg2, connections=conns)
    r3 = generate_anomaly_batch(index, cfg3, connections=conns)
    assert r1.events == r2.events
    assert r1.events != r3.events
    assert set(r1.category_counts.keys()) == set(ANOMALY_CATEGORIES)

    for bad_cfg in (
        AnomalyConfig(count=0),
        AnomalyConfig(count=501),
        AnomalyConfig(seed=-1),
        AnomalyConfig(intensity=0.1),
        AnomalyConfig(intensity=6.0),
        AnomalyConfig(category="unknown_cat"),
        AnomalyConfig(category_weights={}),
        AnomalyConfig(category_weights={"statistical": -1.0}),
        AnomalyConfig(
            start_utc=datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc),
            end_utc=datetime(2026, 1, 5, 11, 0, tzinfo=timezone.utc),
        ),
        AnomalyConfig(target_node_ids=(9999,)),
    ):
        with pytest.raises(AnomalyConfigError):
            generate_anomaly_batch(index, bad_cfg, connections=conns)
