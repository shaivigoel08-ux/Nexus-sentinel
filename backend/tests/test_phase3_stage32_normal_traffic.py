"""Stage 3.2 tests: statistical distributions, temporal NHPP, Markov states, and topology-aware normal traffic."""

from __future__ import annotations

from datetime import datetime, timezone

import numpy as np
import pytest

from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES
from app.models.sentinel import NetworkConnection, NetworkNode
from app.telemetry_engine.distributions import (
    DistributionParameterError,
    sample_beta_bounded,
    sample_clipped_pareto,
    sample_exponential_interarrival,
    sample_lognormal_from_mean_std,
    sample_negative_binomial,
    sample_poisson,
)
from app.telemetry_engine.normal import (
    MARKOV_STATES,
    MAX_NORMAL_BATCH_SIZE,
    MarkovStateTracker,
    MarkovTransitionMatrix,
    NormalGeneratorError,
    NormalTrafficGenerator,
    TopologyTrafficIndex,
    generate_normal_batch,
)
from app.telemetry_engine.profiles import resolve_node_profile
from app.telemetry_engine.temporal import (
    TemporalConfig,
    diurnal_curve_factor,
    nhpp_rate_per_second,
    sample_nhpp_timestamps,
)
from app.telemetry_engine.validation import assert_no_ground_truth_leakage, validate_protocol_port


def _build_sample_topology() -> tuple[list[NetworkNode], list[NetworkConnection]]:
    nodes = [
        NetworkNode(
            id=1,
            code="NS-EPT-001",
            name="Eng Workstation",
            node_type="endpoint",
            status="healthy",
            lifecycle_status="active",
            service_roles=["developer-workstation"],
            department_id=4,
            zone_id=5,
        ),
        NetworkNode(
            id=2,
            code="NS-SRV-001",
            name="Auth IdP",
            node_type="server",
            status="healthy",
            lifecycle_status="active",
            service_roles=["auth-idp"],
            department_id=2,
            zone_id=3,
        ),
        NetworkNode(
            id=3,
            code="NS-DB-001",
            name="Primary PG",
            node_type="database",
            status="healthy",
            lifecycle_status="active",
            service_roles=["postgresql-primary"],
            department_id=5,
            zone_id=4,
        ),
        NetworkNode(
            id=4,
            code="NS-EPT-ISO",
            name="Isolated Endpoint",
            node_type="endpoint",
            status="isolated",
            lifecycle_status="active",
            service_roles=["finance-terminal"],
            department_id=5,
            zone_id=5,
        ),
        NetworkNode(
            id=5,
            code="NS-CLD-001",
            name="API Gateway",
            node_type="cloud",
            status="healthy",
            lifecycle_status="active",
            service_roles=["api-gateway"],
            department_id=3,
            zone_id=2,
        ),
    ]
    conns = [
        # Eligible unidirectional: endpoint -> server (permitted)
        NetworkConnection(
            id=101,
            source_id=1,
            target_id=2,
            link_type="internal",
            active=True,
            direction="unidirectional",
            allowed_protocols=["HTTPS", "SSH"],
            allowed_ports=[443, 22],
            policy_status="permitted",
            enforcement_state="unblocked",
        ),
        # Eligible unidirectional: server -> database (restricted)
        NetworkConnection(
            id=102,
            source_id=2,
            target_id=3,
            link_type="privileged",
            active=True,
            direction="unidirectional",
            allowed_protocols=["PostgreSQL"],
            allowed_ports=[5432],
            policy_status="restricted",
            enforcement_state="restricted",
        ),
        # Blocked edge: endpoint -> cloud
        NetworkConnection(
            id=103,
            source_id=1,
            target_id=5,
            link_type="blocked",
            active=True,
            direction="bidirectional",
            allowed_protocols=["HTTPS"],
            allowed_ports=[443],
            policy_status="permitted",
            enforcement_state="blocked",
        ),
        # Prohibited legacy edge: endpoint -> database
        NetworkConnection(
            id=104,
            source_id=1,
            target_id=3,
            link_type="legacy",
            active=True,
            direction="unidirectional",
            allowed_protocols=["PostgreSQL"],
            allowed_ports=[5432],
            policy_status="prohibited",
            enforcement_state="unblocked",
        ),
        # Inactive edge: cloud -> server
        NetworkConnection(
            id=105,
            source_id=5,
            target_id=2,
            link_type="disabled",
            active=False,
            direction="unidirectional",
            allowed_protocols=["HTTPS"],
            allowed_ports=[443],
            policy_status="permitted",
            enforcement_state="unblocked",
        ),
        # Edge from isolated node (must not produce normal traffic)
        NetworkConnection(
            id=106,
            source_id=4,
            target_id=2,
            link_type="internal",
            active=True,
            direction="unidirectional",
            allowed_protocols=["HTTPS"],
            allowed_ports=[443],
            policy_status="permitted",
            enforcement_state="unblocked",
        ),
    ]
    return nodes, conns


def test_statistical_distributions_bounds_and_validation():
    rng = np.random.Generator(np.random.PCG64(123))

    ln_samples = [sample_lognormal_from_mean_std(rng, 2.0e6, 0.8e6, lo=0.0, hi=5.0e8) for _ in range(300)]
    assert all(0.0 <= x <= 5.0e8 for x in ln_samples)
    assert np.median(ln_samples) < np.mean(ln_samples)  # right-skewed

    par_samples = [sample_clipped_pareto(rng, 1.0e5, 2.2, lo=0.0, hi=1.0e7) for _ in range(200)]
    assert all(0.0 <= x <= 1.0e7 for x in par_samples)

    poi_samples = [sample_poisson(rng, 25.0, lo=0.0, hi=2000.0) for _ in range(200)]
    assert all(0.0 <= x <= 2000.0 and x == int(x) for x in poi_samples)

    nb_samples = [sample_negative_binomial(rng, 3.0, dispersion=1.5, lo=0.0, hi=500.0) for _ in range(300)]
    assert all(0.0 <= x <= 500.0 and x == int(x) for x in nb_samples)
    assert np.var(nb_samples) > np.mean(nb_samples) * 0.8

    beta_samples = [sample_beta_bounded(rng, 45.0, 10.0, lo=0.0, hi=100.0) for _ in range(300)]
    assert all(0.0 <= x <= 100.0 for x in beta_samples)

    dt = sample_exponential_interarrival(rng, 0.5)
    assert 0.0 < dt <= 3600.0

    with pytest.raises(DistributionParameterError):
        sample_lognormal_from_mean_std(rng, -1.0, 1.0)
    with pytest.raises(DistributionParameterError):
        sample_negative_binomial(rng, 1.0, dispersion=0.0)
    with pytest.raises(DistributionParameterError):
        sample_exponential_interarrival(rng, 0.0)


def test_temporal_diurnal_weekend_maintenance_and_nhpp():
    ws_node = NetworkNode(id=1, code="NS-EPT-1", name="WS", node_type="endpoint", service_roles=["finance-terminal"])
    srv_node = NetworkNode(id=2, code="NS-SRV-1", name="CI", node_type="server", service_roles=["ci-cd"])
    ws_prof = resolve_node_profile(ws_node, department_code="DEPT-FIN", zone_code="workforce")
    srv_prof = resolve_node_profile(srv_node, department_code="DEPT-ENG", zone_code="core-services")

    cfg = TemporalConfig(base_rate_per_minute=20.0)
    mon_peak = datetime(2026, 1, 5, 13, 0, tzinfo=timezone.utc)  # Monday 13:00 UTC
    mon_night = datetime(2026, 1, 5, 3, 0, tzinfo=timezone.utc)  # Monday 03:00 UTC (maintenance window)
    sat_peak = datetime(2026, 1, 10, 13, 0, tzinfo=timezone.utc)  # Saturday 13:00 UTC

    assert diurnal_curve_factor(mon_peak, ws_prof, cfg) > diurnal_curve_factor(mon_night, ws_prof, cfg)
    assert diurnal_curve_factor(mon_peak, ws_prof, cfg) > diurnal_curve_factor(sat_peak, ws_prof, cfg)
    # Batch CI server is boosted during nightly maintenance window (02:00-04:00 UTC)
    assert diurnal_curve_factor(mon_night, srv_prof, cfg) > diurnal_curve_factor(mon_night, ws_prof, cfg)
    assert nhpp_rate_per_second(mon_peak, ws_prof, cfg) > nhpp_rate_per_second(mon_night, ws_prof, cfg)

    rng = np.random.Generator(np.random.PCG64(77))
    ts_list = sample_nhpp_timestamps(
        rng,
        datetime(2026, 1, 5, 10, 0, tzinfo=timezone.utc),
        datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc),
        max_events=50,
        profile=ws_prof,
        config=cfg,
    )
    assert 1 <= len(ts_list) <= 50
    assert ts_list == sorted(ts_list)
    assert all(t.tzinfo == timezone.utc for t in ts_list)


def test_markov_tracker_validation_and_transitions():
    with pytest.raises(NormalGeneratorError):
        MarkovTransitionMatrix(idle=(0.5, 0.5, 0.5)).validate()

    rng1 = np.random.Generator(np.random.PCG64(99))
    rng2 = np.random.Generator(np.random.PCG64(99))
    t1 = MarkovStateTracker()
    t2 = MarkovStateTracker()

    seq1 = [t1.step(1, rng1, activity_mult=1.3) for _ in range(30)]
    seq2 = [t2.step(1, rng2, activity_mult=1.3) for _ in range(30)]
    assert seq1 == seq2
    assert set(seq1).issubset(set(MARKOV_STATES))


def test_topology_aware_routing_isolated_blocked_prohibited_and_no_fabrication():
    nodes, conns = _build_sample_topology()
    index = TopologyTrafficIndex(
        nodes,
        conns,
        department_codes={2: "DEPT-IAM", 3: "DEPT-OPS", 4: "DEPT-ENG", 5: "DEPT-FIN"},
        zone_codes={2: "cloud-fabric", 3: "core-services", 4: "data-vault", 5: "workforce"},
    )

    # Isolated node (4) and cloud node with only inactive/blocked edges (5) have no eligible routes
    eligible_ids = {n.id for n in index.eligible_sources()}
    assert 4 not in eligible_ids
    assert 5 not in eligible_ids
    assert 1 in eligible_ids
    assert 2 in eligible_ids

    # Generating specifically for isolated node 4 or unrouted node 5 yields 0 events (no fabrication)
    iso_summary = generate_normal_batch(index, count=20, seed=42, source_node_id=4)
    assert iso_summary.generated_count == 0

    unrouted_summary = generate_normal_batch(index, count=20, seed=42, source_node_id=5)
    assert unrouted_summary.generated_count == 0

    # Full batch must never use blocked (103), prohibited (104), inactive (105), or isolated (106) edges
    summary = generate_normal_batch(index, count=60, seed=42)
    assert summary.generated_count == 60
    used_conn_ids = {ev.connection_id for ev in summary.events}
    assert used_conn_ids.issubset({101, 102})
    for ev in summary.events:
        assert ev.source_node_id not in (4, 5)
        assert ev.destination_node_id not in (4, 5)
        assert ev.is_policy_violation is False
        validate_protocol_port(ev.protocol, ev.destination_port, allow_none_port=False, strict_affinity=True)
        assert_no_ground_truth_leakage(ev.features)
        for fname in FEATURE_NAMES:
            lo, hi = FEATURE_BOUNDS[fname]
            assert lo <= ev.features[fname] <= hi


def test_asset_profile_differences_reproducibility_and_bounds():
    nodes, conns = _build_sample_topology()
    index = TopologyTrafficIndex(
        nodes,
        conns,
        department_codes={2: "DEPT-IAM", 3: "DEPT-OPS", 4: "DEPT-ENG", 5: "DEPT-FIN"},
        zone_codes={2: "cloud-fabric", 3: "core-services", 4: "data-vault", 5: "workforce"},
    )

    start = datetime(2026, 1, 5, 13, 0, tzinfo=timezone.utc)
    end = datetime(2026, 1, 5, 15, 0, tzinfo=timezone.utc)

    b1 = generate_normal_batch(index, count=30, seed=2026, start_utc=start, end_utc=end)
    b2 = generate_normal_batch(index, count=30, seed=2026, start_utc=start, end_utc=end)
    b3 = generate_normal_batch(index, count=30, seed=9999, start_utc=start, end_utc=end)
    assert b1.events == b2.events
    assert b1.events != b3.events

    # Endpoint (1) vs Server (2) exhibit distinct traffic volumes and protocols
    ept_batch = generate_normal_batch(index, count=40, seed=42, source_node_id=1, start_utc=start, end_utc=end)
    srv_batch = generate_normal_batch(index, count=40, seed=42, source_node_id=2, start_utc=start, end_utc=end)
    assert {e.protocol for e in srv_batch.events} == {"PostgreSQL"}
    assert {e.protocol for e in ept_batch.events}.issubset({"HTTPS", "SSH"})
    assert np.mean([e.features["traffic_bytes"] for e in srv_batch.events]) > np.mean(
        [e.features["traffic_bytes"] for e in ept_batch.events]
    )

    # Bounded batch enforcement
    gen = NormalTrafficGenerator(index, seed=42)
    with pytest.raises(NormalGeneratorError):
        list(gen.iter_events(count=MAX_NORMAL_BATCH_SIZE + 1))
