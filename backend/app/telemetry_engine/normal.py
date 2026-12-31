"""Topology-aware, Markov-stateful normal traffic generator (Stage 3.2)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator, Optional, Sequence

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES
from app.models.sentinel import Department, NetworkConnection, NetworkNode, NetworkZone
from app.telemetry_engine.distributions import (
    sample_beta_bounded,
    sample_clipped_pareto,
    sample_lognormal_from_mean_std,
    sample_negative_binomial,
    sample_poisson,
)
from app.telemetry_engine.profiles import BehaviourProfile, resolve_node_profile
from app.telemetry_engine.temporal import (
    TemporalConfig,
    diurnal_curve_factor,
    ensure_utc,
    sample_nhpp_timestamps,
    temporal_feature_modifiers,
)
from app.telemetry_engine.validation import PROTOCOL_PORT_MAP, validate_protocol_port

MARKOV_STATES: tuple[str, ...] = ("idle", "active", "burst")
MAX_NORMAL_BATCH_SIZE = 500


class NormalGeneratorError(ValueError):
    """Raised when normal traffic generation configuration or state is invalid."""


@dataclass(frozen=True)
class MarkovTransitionMatrix:
    """Configurable row-stochastic 3-state Markov matrix for idle/active/burst."""

    idle: tuple[float, float, float] = (0.70, 0.27, 0.03)
    active: tuple[float, float, float] = (0.18, 0.72, 0.10)
    burst: tuple[float, float, float] = (0.15, 0.55, 0.30)

    def validate(self) -> "MarkovTransitionMatrix":
        for name in MARKOV_STATES:
            row = getattr(self, name)
            if len(row) != 3 or any(p < 0.0 for p in row) or abs(sum(row) - 1.0) > 1e-6:
                raise NormalGeneratorError(f"Markov row '{name}' must have 3 non-negative probs summing to 1.0")
        return self

    def row_for(self, state: str) -> tuple[float, float, float]:
        if state not in MARKOV_STATES:
            raise NormalGeneratorError(f"Unknown Markov state: {state}")
        return getattr(self, state)


STATE_FEATURE_MULTIPLIERS: dict[str, dict[str, float]] = {
    "idle": {
        "traffic_bytes": 0.35,
        "connection_frequency": 0.40,
        "failed_connections": 0.50,
        "auth_failures": 0.40,
        "cpu_utilization": 0.70,
        "memory_utilization": 0.85,
        "packet_loss_pct": 0.70,
        "bytes_out_ratio": 0.80,
        "duration_ms": 0.75,
    },
    "active": {
        "traffic_bytes": 1.0,
        "connection_frequency": 1.0,
        "failed_connections": 1.0,
        "auth_failures": 1.0,
        "cpu_utilization": 1.0,
        "memory_utilization": 1.0,
        "packet_loss_pct": 1.0,
        "bytes_out_ratio": 1.0,
        "duration_ms": 1.0,
    },
    "burst": {
        "traffic_bytes": 1.85,
        "connection_frequency": 1.65,
        "failed_connections": 1.15,
        "auth_failures": 1.10,
        "cpu_utilization": 1.30,
        "memory_utilization": 1.15,
        "packet_loss_pct": 1.15,
        "bytes_out_ratio": 1.15,
        "duration_ms": 1.45,
    },
}


@dataclass
class MarkovStateTracker:
    """Reproducible per-asset Markov state tracker."""

    matrix: MarkovTransitionMatrix = field(default_factory=MarkovTransitionMatrix)
    states: dict[int, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.matrix.validate()

    def current_state(self, node_id: int) -> str:
        return self.states.get(node_id, "active")

    def step(self, node_id: int, rng: np.random.Generator, activity_mult: float = 1.0) -> str:
        cur = self.current_state(node_id)
        p_idle, p_active, p_burst = self.matrix.row_for(cur)
        # Modulate transition bias gently with diurnal activity multiplier
        if activity_mult < 0.5:
            p_idle = min(0.92, p_idle + 0.15)
            rem = 1.0 - p_idle
            denom = max(1e-9, p_active + p_burst)
            p_active, p_burst = rem * (p_active / denom), rem * (p_burst / denom)
        elif activity_mult > 1.2:
            p_burst = min(0.55, p_burst + 0.08)
            rem = 1.0 - p_burst
            denom = max(1e-9, p_idle + p_active)
            p_idle, p_active = rem * (p_idle / denom), rem * (p_active / denom)

        probs = np.array([p_idle, p_active, p_burst], dtype=float)
        probs /= probs.sum()
        nxt = str(rng.choice(MARKOV_STATES, p=probs))
        self.states[node_id] = nxt
        return nxt


@dataclass(frozen=True)
class EligibleRoute:
    """A topology-compliant, unblocked communication edge from source to target."""

    connection_id: int
    source_node: NetworkNode
    target_node: NetworkNode
    protocol: str
    destination_port: int
    policy_status: str


@dataclass(frozen=True)
class GeneratedNormalEvent:
    """Structured normal telemetry payload ready for persistence or streaming."""

    timestamp: datetime
    source_node_id: int
    source_code: str
    destination_node_id: int
    destination_code: str
    connection_id: int
    protocol: str
    destination_port: int
    duration_ms: float
    markov_state: str
    features: dict[str, float]
    scenario_tag: str = "normal"
    synthetic_label: str = "normal"
    is_policy_violation: bool = False


@dataclass(frozen=True)
class NormalGenerationSummary:
    events: list[GeneratedNormalEvent]
    requested_count: int
    generated_count: int
    skipped_no_route: int
    seed: int


def _is_node_eligible(node: NetworkNode) -> bool:
    return (
        getattr(node, "status", "healthy") != "isolated"
        and getattr(node, "lifecycle_status", "active") == "active"
    )


def _select_protocol_and_port(
    conn: NetworkConnection,
    profile: BehaviourProfile,
    rng: np.random.Generator,
) -> Optional[tuple[str, int]]:
    conn_protos = [str(p).strip() for p in (conn.allowed_protocols or []) if str(p).strip() in PROTOCOL_PORT_MAP]
    conn_ports = [int(p) for p in (conn.allowed_ports or []) if 1 <= int(p) <= 65535]
    if not conn_protos or not conn_ports:
        return None

    valid_pairs: list[tuple[str, int]] = []
    preferred_pairs: list[tuple[str, int]] = []
    for proto in conn_protos:
        for port in conn_ports:
            if port in PROTOCOL_PORT_MAP[proto]:
                pair = (proto, port)
                valid_pairs.append(pair)
                if proto in profile.protocol_affinities or port in profile.port_affinities:
                    preferred_pairs.append(pair)

    pool = preferred_pairs or valid_pairs
    if not pool:
        return None
    chosen = pool[int(rng.integers(0, len(pool)))]
    return validate_protocol_port(chosen[0], chosen[1], allow_none_port=False, strict_affinity=True)


class TopologyTrafficIndex:
    """In-memory topology index enforcing active, unblocked, policy-compliant routing."""

    def __init__(
        self,
        nodes: Sequence[NetworkNode],
        connections: Sequence[NetworkConnection],
        *,
        department_codes: Optional[dict[int, str]] = None,
        zone_codes: Optional[dict[int, str]] = None,
    ) -> None:
        self.nodes_by_id: dict[int, NetworkNode] = {n.id: n for n in nodes}
        self.dept_codes = department_codes or {}
        self.zone_codes = zone_codes or {}
        self.profiles: dict[int, BehaviourProfile] = {}
        self.outgoing_edges: dict[int, list[tuple[NetworkConnection, NetworkNode]]] = {n.id: [] for n in nodes}

        for node in nodes:
            dept_code = self.dept_codes.get(node.department_id) if node.department_id else None
            zone_code = self.zone_codes.get(node.zone_id) if node.zone_id else None
            self.profiles[node.id] = resolve_node_profile(node, department_code=dept_code, zone_code=zone_code)

        for conn in connections:
            if not getattr(conn, "active", True):
                continue
            if getattr(conn, "enforcement_state", "unblocked") == "blocked":
                continue
            if getattr(conn, "policy_status", "unclassified") == "prohibited":
                continue

            src = self.nodes_by_id.get(conn.source_id)
            dst = self.nodes_by_id.get(conn.target_id)
            if src is None or dst is None:
                continue
            if not (_is_node_eligible(src) and _is_node_eligible(dst)):
                continue

            self.outgoing_edges[src.id].append((conn, dst))
            if getattr(conn, "direction", "unidirectional") == "bidirectional":
                self.outgoing_edges[dst.id].append((conn, src))

    @classmethod
    def from_db(cls, db: Session) -> "TopologyTrafficIndex":
        nodes = db.scalars(select(NetworkNode).order_by(NetworkNode.id)).all()
        connections = db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all()
        dept_codes = dict(db.execute(select(Department.id, Department.code)).all())
        zone_codes = dict(db.execute(select(NetworkZone.id, NetworkZone.code)).all())
        return cls(nodes, connections, department_codes=dept_codes, zone_codes=zone_codes)

    def eligible_sources(self) -> list[NetworkNode]:
        return [
            self.nodes_by_id[nid]
            for nid in sorted(self.nodes_by_id)
            if _is_node_eligible(self.nodes_by_id[nid]) and self.outgoing_edges.get(nid)
        ]

    def sample_route(self, source_node_id: int, rng: np.random.Generator) -> Optional[EligibleRoute]:
        src = self.nodes_by_id.get(source_node_id)
        if src is None or not _is_node_eligible(src):
            return None
        candidates = self.outgoing_edges.get(source_node_id, [])
        if not candidates:
            return None

        profile = self.profiles[source_node_id]
        # Prefer destinations matching BehaviourProfile.expected_target_types when available
        preferred = [
            (c, dst) for c, dst in candidates if dst.node_type in profile.expected_target_types
        ]
        pool = preferred or candidates

        # Shuffle deterministic candidate order via RNG to find a valid protocol/port edge
        order = rng.permutation(len(pool))
        for idx in order:
            conn, dst = pool[int(idx)]
            proto_port = _select_protocol_and_port(conn, profile, rng)
            if proto_port is not None:
                return EligibleRoute(
                    connection_id=conn.id,
                    source_node=src,
                    target_node=dst,
                    protocol=proto_port[0],
                    destination_port=proto_port[1],
                    policy_status=getattr(conn, "policy_status", "unclassified"),
                )
        return None


class NormalTrafficGenerator:
    """Reproducible, topology-aware normal traffic generator."""

    def __init__(
        self,
        index: TopologyTrafficIndex,
        *,
        seed: int = 42,
        temporal_config: Optional[TemporalConfig] = None,
        markov_matrix: Optional[MarkovTransitionMatrix] = None,
    ) -> None:
        self.index = index
        self.seed = int(seed)
        self.rng = np.random.Generator(np.random.PCG64(self.seed))
        self.temporal_config = (temporal_config or TemporalConfig()).validate()
        self.tracker = MarkovStateTracker(matrix=markov_matrix or MarkovTransitionMatrix())

    def _sample_features(
        self,
        profile: BehaviourProfile,
        timestamp_utc: datetime,
        markov_state: str,
    ) -> tuple[dict[str, float], float]:
        t_mods = temporal_feature_modifiers(timestamp_utc, profile=profile, config=self.temporal_config)
        s_mods = STATE_FEATURE_MULTIPLIERS[markov_state]

        def _adj(name: str) -> tuple[float, float, float, float]:
            mean, std = profile.feature_baselines[name]
            mult = t_mods.get(name, 1.0) * s_mods.get(name, 1.0)
            lo, hi = FEATURE_BOUNDS[name]
            return float(np.clip(mean * mult, lo, hi)), std * max(0.5, mult), lo, hi

        tb_mean, tb_std, tb_lo, tb_hi = _adj("traffic_bytes")
        if markov_state == "burst" and float(self.rng.uniform(0.0, 1.0)) < 0.25:
            traffic_bytes = sample_clipped_pareto(self.rng, max(1.0, tb_mean * 0.6), alpha=2.4, lo=tb_lo, hi=tb_hi)
        else:
            traffic_bytes = sample_lognormal_from_mean_std(self.rng, tb_mean, tb_std, lo=tb_lo, hi=tb_hi)

        cf_mean, _, cf_lo, cf_hi = _adj("connection_frequency")
        connection_frequency = sample_poisson(self.rng, cf_mean, lo=cf_lo, hi=cf_hi)

        fc_mean, _, fc_lo, fc_hi = _adj("failed_connections")
        failed_connections = sample_negative_binomial(self.rng, fc_mean, dispersion=2.2, lo=fc_lo, hi=fc_hi)

        af_mean, _, af_lo, af_hi = _adj("auth_failures")
        auth_failures = sample_negative_binomial(self.rng, af_mean, dispersion=1.8, lo=af_lo, hi=af_hi)

        cpu_mean, cpu_std, cpu_lo, cpu_hi = _adj("cpu_utilization")
        cpu_utilization = sample_beta_bounded(self.rng, cpu_mean, cpu_std, lo=cpu_lo, hi=cpu_hi)

        mem_mean, mem_std, mem_lo, mem_hi = _adj("memory_utilization")
        memory_utilization = sample_beta_bounded(self.rng, mem_mean, mem_std, lo=mem_lo, hi=mem_hi)

        pkt_mean, pkt_std, pkt_lo, pkt_hi = _adj("packet_loss_pct")
        packet_loss_pct = sample_beta_bounded(self.rng, pkt_mean, pkt_std, lo=pkt_lo, hi=pkt_hi)

        bor_mean, bor_std, bor_lo, bor_hi = _adj("bytes_out_ratio")
        bytes_out_ratio = sample_beta_bounded(self.rng, bor_mean, bor_std, lo=bor_lo, hi=bor_hi)

        dur_mean = 110.0 * s_mods["duration_ms"]
        duration_ms = round(sample_lognormal_from_mean_std(self.rng, dur_mean, dur_mean * 0.45, lo=5.0, hi=60_000.0), 2)

        features = {
            "traffic_bytes": round(traffic_bytes, 2),
            "connection_frequency": round(connection_frequency, 2),
            "failed_connections": round(failed_connections, 2),
            "auth_failures": round(auth_failures, 2),
            "cpu_utilization": round(cpu_utilization, 2),
            "memory_utilization": round(memory_utilization, 2),
            "packet_loss_pct": round(packet_loss_pct, 3),
            "bytes_out_ratio": round(bytes_out_ratio, 4),
        }
        # Ensure exact FEATURE_NAMES coverage
        return {name: features[name] for name in FEATURE_NAMES}, duration_ms

    def iter_events(
        self,
        count: int,
        *,
        start_utc: Optional[datetime] = None,
        end_utc: Optional[datetime] = None,
        source_node_id: Optional[int] = None,
    ) -> Iterator[GeneratedNormalEvent]:
        """Incrementally yield up to `count` topology-aware normal events."""
        if count < 0 or count > MAX_NORMAL_BATCH_SIZE:
            raise NormalGeneratorError(f"count must be in [0, {MAX_NORMAL_BATCH_SIZE}], got {count}")
        if count == 0:
            return

        if source_node_id is not None:
            src = self.index.nodes_by_id.get(source_node_id)
            sources = [src] if (src is not None and _is_node_eligible(src)) else []
        else:
            sources = self.index.eligible_sources()

        if not sources:
            return

        start = ensure_utc(start_utc or datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc))
        end = ensure_utc(end_utc or (start + timedelta(hours=2)))
        timestamps = sample_nhpp_timestamps(
            self.rng, start, end, max_events=count, config=self.temporal_config
        )
        if not timestamps:
            timestamps = [start + timedelta(seconds=i) for i in range(count)]

        for ts in timestamps:
            # Weight source selection by current diurnal activity of each node
            weights = np.array(
                [diurnal_curve_factor(ts, profile=self.index.profiles[n.id], config=self.temporal_config) for n in sources],
                dtype=float,
            )
            probs = weights / weights.sum()
            src_node = sources[int(self.rng.choice(len(sources), p=probs))]
            route = self.index.sample_route(src_node.id, self.rng)
            if route is None:
                continue

            profile = self.index.profiles[src_node.id]
            act_mult = diurnal_curve_factor(ts, profile=profile, config=self.temporal_config)
            markov_state = self.tracker.step(src_node.id, self.rng, activity_mult=act_mult)
            features, duration_ms = self._sample_features(profile, ts, markov_state)

            yield GeneratedNormalEvent(
                timestamp=ts,
                source_node_id=src_node.id,
                source_code=src_node.code,
                destination_node_id=route.target_node.id,
                destination_code=route.target_node.code,
                connection_id=route.connection_id,
                protocol=route.protocol,
                destination_port=route.destination_port,
                duration_ms=duration_ms,
                markov_state=markov_state,
                features=features,
            )


def generate_normal_batch(
    index: TopologyTrafficIndex,
    *,
    count: int = 25,
    seed: int = 42,
    start_utc: Optional[datetime] = None,
    end_utc: Optional[datetime] = None,
    source_node_id: Optional[int] = None,
    temporal_config: Optional[TemporalConfig] = None,
    markov_matrix: Optional[MarkovTransitionMatrix] = None,
) -> NormalGenerationSummary:
    """Generate a bounded, reproducible batch of normal telemetry events."""
    gen = NormalTrafficGenerator(
        index,
        seed=seed,
        temporal_config=temporal_config,
        markov_matrix=markov_matrix,
    )
    events = list(
        gen.iter_events(
            count=count,
            start_utc=start_utc,
            end_utc=end_utc,
            source_node_id=source_node_id,
        )
    )
    return NormalGenerationSummary(
        events=events,
        requested_count=count,
        generated_count=len(events),
        skipped_no_route=max(0, count - len(events)) if not gen.index.eligible_sources() else 0,
        seed=seed,
    )
