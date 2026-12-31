"""Topology-aware, profile-relative synthetic anomaly generation engine (Stage 3.3)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator, Optional

import numpy as np

from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES
from app.models.sentinel import NetworkConnection, NetworkNode
from app.telemetry_engine.distributions import (
    sample_beta_bounded,
    sample_clipped_pareto,
    sample_lognormal_from_mean_std,
    sample_negative_binomial,
    sample_poisson,
)
from app.telemetry_engine.normal import MAX_NORMAL_BATCH_SIZE, TopologyTrafficIndex
from app.telemetry_engine.profiles import BehaviourProfile
from app.telemetry_engine.temporal import (
    TemporalConfig,
    active_maintenance_window,
    diurnal_curve_factor,
    ensure_utc,
)
from app.telemetry_engine.validation import PROTOCOL_PORT_MAP, assert_no_ground_truth_leakage

ANOMALY_CATEGORIES: tuple[str, ...] = (
    "statistical",
    "behavioural",
    "temporal",
    "topology_policy",
)
SEVERITY_LEVELS: tuple[str, ...] = ("low", "medium", "high", "critical")


class AnomalyConfigError(ValueError):
    """Raised when AnomalyConfig or anomaly generation inputs are invalid."""


@dataclass(frozen=True)
class AnomalyConfig:
    """Validated configuration for Stage 3.3 anomaly generation."""

    count: int = 10
    seed: int = 42
    category: Optional[str] = None
    category_weights: Optional[dict[str, float]] = None
    target_node_ids: Optional[tuple[int, ...]] = None
    start_utc: Optional[datetime] = None
    end_utc: Optional[datetime] = None
    intensity: float = 1.5
    dataset_uid: Optional[str] = None

    def validate(self) -> "AnomalyConfig":
        if self.count < 1 or self.count > MAX_NORMAL_BATCH_SIZE:
            raise AnomalyConfigError(f"count must be in [1, {MAX_NORMAL_BATCH_SIZE}], got {self.count}")
        if self.seed < 0:
            raise AnomalyConfigError(f"seed must be >= 0, got {self.seed}")
        if not (0.5 <= self.intensity <= 5.0):
            raise AnomalyConfigError(f"intensity must be in [0.5, 5.0], got {self.intensity}")
        if self.category is not None and self.category not in ANOMALY_CATEGORIES:
            raise AnomalyConfigError(f"category must be one of {ANOMALY_CATEGORIES}, got {self.category}")
        if self.category_weights is not None:
            if not self.category_weights:
                raise AnomalyConfigError("category_weights must not be empty when provided")
            for k, w in self.category_weights.items():
                if k not in ANOMALY_CATEGORIES or w < 0.0:
                    raise AnomalyConfigError(f"Invalid category weight ({k}: {w})")
            if sum(self.category_weights.values()) <= 0.0:
                raise AnomalyConfigError("category_weights must sum to > 0")
        if self.start_utc is not None and self.end_utc is not None:
            if ensure_utc(self.end_utc) <= ensure_utc(self.start_utc):
                raise AnomalyConfigError("end_utc must be strictly greater than start_utc")
        return self


@dataclass(frozen=True)
class GeneratedAnomalyEvent:
    """Synthetic anomaly event with strict separation of observable vs. ground-truth fields."""

    # Observable telemetry
    timestamp: datetime
    source_node_id: int
    source_code: str
    destination_node_id: Optional[int]
    destination_code: Optional[str]
    connection_id: Optional[int]
    protocol: str
    destination_port: int
    duration_ms: float
    features: dict[str, float]

    # Ground-truth & generator metadata (never passed to ML FEATURE_NAMES, no ML score/confidence)
    anomaly_category: str
    ground_truth_category: str
    ground_truth_severity: str
    generator_intensity: float
    observable_deviation_z: float
    scenario_tag: str
    synthetic_label: str = "anomalous"
    is_policy_violation: bool = False
    attempted_only: bool = False
    campaign_uid: Optional[str] = None
    campaign_stage: Optional[str] = None
    dataset_uid: Optional[str] = None


@dataclass(frozen=True)
class AnomalyGenerationSummary:
    events: list[GeneratedAnomalyEvent]
    requested_count: int
    generated_count: int
    category_counts: dict[str, int]
    seed: int


def _compute_observable_z(features: dict[str, float], profile: BehaviourProfile) -> float:
    """Compute max positive z-score deviation relative to the asset's own BehaviourProfile."""
    max_z = 0.0
    for fname in FEATURE_NAMES:
        mean, std = profile.feature_baselines[fname]
        denom = max(std, 1e-3)
        z = abs(features[fname] - mean) / denom
        if z > max_z:
            max_z = z
    return round(max_z, 3)


def _derive_ground_truth_severity(intensity: float, criticality: Optional[int], is_policy_violation: bool) -> str:
    crit = criticality if criticality is not None else 2
    score = intensity + (0.25 * max(1, min(5, crit))) + (0.6 if is_policy_violation else 0.0)
    if score >= 3.8:
        return "critical"
    if score >= 2.6:
        return "high"
    if score >= 1.7:
        return "medium"
    return "low"


def _pick_valid_proto_port(
    rng: np.random.Generator,
    preferred_protocols: tuple[str, ...],
) -> tuple[str, int]:
    proto = preferred_protocols[int(rng.integers(0, len(preferred_protocols)))]
    ports = sorted(PROTOCOL_PORT_MAP.get(proto, frozenset({443})))
    port = ports[int(rng.integers(0, len(ports)))]
    return proto, port


def _baseline_features_for_profile(
    profile: BehaviourProfile,
    rng: np.random.Generator,
) -> dict[str, float]:
    out: dict[str, float] = {}
    for fname in FEATURE_NAMES:
        mean, std = profile.feature_baselines[fname]
        lo, hi = FEATURE_BOUNDS[fname]
        if fname == "traffic_bytes":
            val = sample_lognormal_from_mean_std(rng, mean, std, lo=lo, hi=hi)
        elif fname == "connection_frequency":
            val = sample_poisson(rng, mean, lo=lo, hi=hi)
        elif fname in ("failed_connections", "auth_failures"):
            val = sample_negative_binomial(rng, mean, dispersion=2.0, lo=lo, hi=hi)
        else:
            val = sample_beta_bounded(rng, mean, std, lo=lo, hi=hi)
        out[fname] = val
    return out


class AnomalyGenerator:
    """Unified, reproducible Stage 3.3 anomaly generator across 4 anomaly strategies."""

    def __init__(
        self,
        index: TopologyTrafficIndex,
        connections: Optional[list[NetworkConnection]] = None,
        *,
        temporal_config: Optional[TemporalConfig] = None,
    ) -> None:
        self.index = index
        self.all_nodes = [index.nodes_by_id[nid] for nid in sorted(index.nodes_by_id)]
        self.all_connections = list(connections or [])
        self.temporal_config = (temporal_config or TemporalConfig()).validate()

        # Pre-index non-compliant/blocked/inactive edges for topology_policy synthetic attempts
        self.violating_edges: list[tuple[NetworkConnection, NetworkNode, NetworkNode]] = []
        for conn in self.all_connections:
            src = index.nodes_by_id.get(conn.source_id)
            dst = index.nodes_by_id.get(conn.target_id)
            if src is None or dst is None:
                continue
            is_violating = (
                not getattr(conn, "active", True)
                or getattr(conn, "enforcement_state", "unblocked") == "blocked"
                or getattr(conn, "policy_status", "unclassified") in ("prohibited", "restricted")
                or getattr(src, "status", "healthy") == "isolated"
                or getattr(dst, "status", "healthy") == "isolated"
            )
            if is_violating:
                self.violating_edges.append((conn, src, dst))

    def _select_source_nodes(self, config: AnomalyConfig) -> list[NetworkNode]:
        if config.target_node_ids:
            selected = [self.index.nodes_by_id[nid] for nid in config.target_node_ids if nid in self.index.nodes_by_id]
            if not selected:
                raise AnomalyConfigError("None of target_node_ids exist in topology")
            return selected
        if not self.all_nodes:
            raise AnomalyConfigError("Topology contains no nodes")
        return self.all_nodes

    def _pick_category(self, config: AnomalyConfig, rng: np.random.Generator) -> str:
        if config.category is not None:
            return config.category
        if config.category_weights:
            cats = sorted(config.category_weights.keys())
            weights = np.array([config.category_weights[c] for c in cats], dtype=float)
            probs = weights / weights.sum()
            return str(rng.choice(cats, p=probs))
        return ANOMALY_CATEGORIES[int(rng.integers(0, len(ANOMALY_CATEGORIES)))]

    def _generate_statistical(
        self,
        src: NetworkNode,
        profile: BehaviourProfile,
        ts: datetime,
        intensity: float,
        rng: np.random.Generator,
        dataset_uid: Optional[str],
    ) -> GeneratedAnomalyEvent:
        route = self.index.sample_route(src.id, rng)
        dst = route.target_node if route else None
        proto, port = (
            (route.protocol, route.destination_port)
            if route
            else _pick_valid_proto_port(rng, profile.protocol_affinities)
        )
        features = _baseline_features_for_profile(profile, rng)
        target_metric = ("traffic_bytes", "connection_frequency", "cpu_utilization", "memory_utilization", "packet_loss_pct", "bytes_out_ratio")[
            int(rng.integers(0, 6))
        ]
        mean, std = profile.feature_baselines[target_metric]
        lo, hi = FEATURE_BOUNDS[target_metric]
        z_shift = (3.5 + float(rng.uniform(0.5, 2.0))) * intensity

        if target_metric == "traffic_bytes":
            features[target_metric] = sample_clipped_pareto(rng, max(1.0, mean + z_shift * std), alpha=1.8, lo=lo, hi=hi)
        elif target_metric == "connection_frequency":
            features[target_metric] = sample_poisson(rng, min(hi, mean + z_shift * std), lo=lo, hi=hi)
        elif target_metric == "bytes_out_ratio":
            features[target_metric] = sample_beta_bounded(rng, min(0.97, mean + 0.35 * intensity), 0.05, lo=lo, hi=hi)
        else:
            features[target_metric] = sample_beta_bounded(rng, min(hi - 1.0, mean + z_shift * std), max(1.0, std * 0.5), lo=lo, hi=hi)

        features = {k: round(float(np.clip(features[k], FEATURE_BOUNDS[k][0], FEATURE_BOUNDS[k][1])), 4) for k in FEATURE_NAMES}
        assert_no_ground_truth_leakage(features)
        return GeneratedAnomalyEvent(
            timestamp=ts,
            source_node_id=src.id,
            source_code=src.code,
            destination_node_id=dst.id if dst else None,
            destination_code=dst.code if dst else None,
            connection_id=route.connection_id if route else None,
            protocol=proto,
            destination_port=port,
            duration_ms=round(sample_lognormal_from_mean_std(rng, 450.0 * intensity, 180.0, lo=10.0, hi=60_000.0), 2),
            features=features,
            anomaly_category="statistical",
            ground_truth_category=f"statistical_{target_metric}",
            ground_truth_severity=_derive_ground_truth_severity(intensity, src.criticality, False),
            generator_intensity=intensity,
            observable_deviation_z=_compute_observable_z(features, profile),
            scenario_tag="statistical_anomaly",
            is_policy_violation=False,
            attempted_only=False,
            dataset_uid=dataset_uid,
        )

    def _generate_behavioural(
        self,
        src: NetworkNode,
        profile: BehaviourProfile,
        ts: datetime,
        intensity: float,
        rng: np.random.Generator,
        dataset_uid: Optional[str],
    ) -> GeneratedAnomalyEvent:
        unusual_protos = tuple(p for p in PROTOCOL_PORT_MAP if p not in profile.protocol_affinities) or ("SSH", "LDAP")
        proto, port = _pick_valid_proto_port(rng, unusual_protos)

        unusual_targets = [n for n in self.all_nodes if n.id != src.id and n.node_type not in profile.expected_target_types]
        dst = unusual_targets[int(rng.integers(0, len(unusual_targets)))] if unusual_targets else None

        features = _baseline_features_for_profile(profile, rng)
        fc_mean, _ = profile.feature_baselines["failed_connections"]
        af_mean, _ = profile.feature_baselines["auth_failures"]
        features["failed_connections"] = sample_negative_binomial(rng, fc_mean * (2.5 * intensity), dispersion=1.6, lo=0.0, hi=500.0)
        features["auth_failures"] = sample_negative_binomial(rng, af_mean * (3.0 * intensity), dispersion=1.5, lo=0.0, hi=500.0)
        features["bytes_out_ratio"] = sample_beta_bounded(rng, min(0.92, profile.feature_baselines["bytes_out_ratio"][0] + 0.25 * intensity), 0.08, lo=0.0, hi=1.0)
        features = {k: round(float(np.clip(features[k], FEATURE_BOUNDS[k][0], FEATURE_BOUNDS[k][1])), 4) for k in FEATURE_NAMES}
        assert_no_ground_truth_leakage(features)

        return GeneratedAnomalyEvent(
            timestamp=ts,
            source_node_id=src.id,
            source_code=src.code,
            destination_node_id=dst.id if dst else None,
            destination_code=dst.code if dst else None,
            connection_id=None,
            protocol=proto,
            destination_port=port,
            duration_ms=round(sample_lognormal_from_mean_std(rng, 260.0 * intensity, 90.0, lo=10.0, hi=60_000.0), 2),
            features=features,
            anomaly_category="behavioural",
            ground_truth_category="behavioural_profile_deviation",
            ground_truth_severity=_derive_ground_truth_severity(intensity, src.criticality, False),
            generator_intensity=intensity,
            observable_deviation_z=_compute_observable_z(features, profile),
            scenario_tag="behavioural_anomaly",
            is_policy_violation=False,
            attempted_only=False,
            dataset_uid=dataset_uid,
        )

    def _pick_off_hours_timestamp(
        self,
        profile: BehaviourProfile,
        start: datetime,
        end: datetime,
        rng: np.random.Generator,
    ) -> datetime:
        """Select a UTC timestamp outside the asset's peak hours and outside maintenance windows."""
        span_sec = max(60, int((end - start).total_seconds()))
        best_ts = start
        lowest_factor = 999.0
        for _ in range(24):
            cand = start + timedelta(seconds=int(rng.integers(0, span_sec)))
            if active_maintenance_window(cand, self.temporal_config) is not None:
                continue
            factor = diurnal_curve_factor(cand, profile=profile, config=self.temporal_config)
            if factor < lowest_factor:
                lowest_factor = factor
                best_ts = cand
            if factor <= self.temporal_config.off_hours_floor + 0.1:
                return cand
        return best_ts

    def _generate_temporal(
        self,
        src: NetworkNode,
        profile: BehaviourProfile,
        start: datetime,
        end: datetime,
        intensity: float,
        rng: np.random.Generator,
        dataset_uid: Optional[str],
    ) -> GeneratedAnomalyEvent:
        off_ts = self._pick_off_hours_timestamp(profile, start, end, rng)
        route = self.index.sample_route(src.id, rng)
        dst = route.target_node if route else None
        proto, port = (
            (route.protocol, route.destination_port)
            if route
            else _pick_valid_proto_port(rng, profile.protocol_affinities)
        )

        features = _baseline_features_for_profile(profile, rng)
        tb_mean, tb_std = profile.feature_baselines["traffic_bytes"]
        cf_mean, cf_std = profile.feature_baselines["connection_frequency"]
        features["traffic_bytes"] = sample_lognormal_from_mean_std(
            rng, tb_mean * (2.2 * intensity), tb_std * intensity, lo=0.0, hi=FEATURE_BOUNDS["traffic_bytes"][1]
        )
        features["connection_frequency"] = sample_poisson(
            rng, min(FEATURE_BOUNDS["connection_frequency"][1], cf_mean + 3.0 * cf_std * intensity), lo=0.0, hi=FEATURE_BOUNDS["connection_frequency"][1]
        )
        features = {k: round(float(np.clip(features[k], FEATURE_BOUNDS[k][0], FEATURE_BOUNDS[k][1])), 4) for k in FEATURE_NAMES}
        assert_no_ground_truth_leakage(features)

        return GeneratedAnomalyEvent(
            timestamp=off_ts,
            source_node_id=src.id,
            source_code=src.code,
            destination_node_id=dst.id if dst else None,
            destination_code=dst.code if dst else None,
            connection_id=route.connection_id if route else None,
            protocol=proto,
            destination_port=port,
            duration_ms=round(sample_lognormal_from_mean_std(rng, 320.0 * intensity, 110.0, lo=10.0, hi=60_000.0), 2),
            features=features,
            anomaly_category="temporal",
            ground_truth_category="temporal_off_hours_burst",
            ground_truth_severity=_derive_ground_truth_severity(intensity, src.criticality, False),
            generator_intensity=intensity,
            observable_deviation_z=_compute_observable_z(features, profile),
            scenario_tag="temporal_anomaly",
            is_policy_violation=False,
            attempted_only=False,
            dataset_uid=dataset_uid,
        )

    def _generate_topology_policy(
        self,
        src: NetworkNode,
        profile: BehaviourProfile,
        ts: datetime,
        intensity: float,
        rng: np.random.Generator,
        dataset_uid: Optional[str],
    ) -> GeneratedAnomalyEvent:
        conn_id: Optional[int] = None
        if self.violating_edges:
            conn, edge_src, edge_dst = self.violating_edges[int(rng.integers(0, len(self.violating_edges)))]
            src = edge_src
            profile = self.index.profiles[src.id]
            dst = edge_dst
            conn_id = conn.id
            protos = [p for p in (conn.allowed_protocols or []) if p in PROTOCOL_PORT_MAP]
            proto, port = _pick_valid_proto_port(rng, tuple(protos) if protos else ("PostgreSQL", "SSH"))
        else:
            # Synthesize a cross-zone prohibited attempt (e.g. endpoint -> database) without mutating topology
            vault_nodes = [n for n in self.all_nodes if n.id != src.id and n.node_type in ("database", "server")]
            dst = vault_nodes[int(rng.integers(0, len(vault_nodes)))] if vault_nodes else None
            proto, port = ("PostgreSQL", 5432) if (dst and dst.node_type == "database") else ("SSH", 22)

        features = _baseline_features_for_profile(profile, rng)
        fc_mean, _ = profile.feature_baselines["failed_connections"]
        features["failed_connections"] = sample_negative_binomial(rng, max(4.0, fc_mean * 4.0 * intensity), dispersion=1.4, lo=0.0, hi=500.0)
        features["auth_failures"] = sample_negative_binomial(rng, 3.0 * intensity, dispersion=1.5, lo=0.0, hi=500.0)
        features = {k: round(float(np.clip(features[k], FEATURE_BOUNDS[k][0], FEATURE_BOUNDS[k][1])), 4) for k in FEATURE_NAMES}
        assert_no_ground_truth_leakage(features)

        return GeneratedAnomalyEvent(
            timestamp=ts,
            source_node_id=src.id,
            source_code=src.code,
            destination_node_id=dst.id if dst else None,
            destination_code=dst.code if dst else None,
            connection_id=conn_id,
            protocol=proto,
            destination_port=port,
            duration_ms=round(sample_lognormal_from_mean_std(rng, 95.0, 40.0, lo=5.0, hi=10_000.0), 2),
            features=features,
            anomaly_category="topology_policy",
            ground_truth_category="topology_policy_violation_attempt",
            ground_truth_severity=_derive_ground_truth_severity(intensity, src.criticality, True),
            generator_intensity=intensity,
            observable_deviation_z=_compute_observable_z(features, profile),
            scenario_tag="policy_violation_attempt",
            synthetic_label="anomalous",
            is_policy_violation=True,
            attempted_only=True,
            dataset_uid=dataset_uid,
        )

    def iter_anomalies(self, config: AnomalyConfig) -> Iterator[GeneratedAnomalyEvent]:
        """Yield bounded, reproducible anomaly events according to AnomalyConfig."""
        cfg = config.validate()
        rng = np.random.Generator(np.random.PCG64(cfg.seed))
        sources = self._select_source_nodes(cfg)
        start = ensure_utc(cfg.start_utc or datetime(2026, 1, 5, 0, 0, tzinfo=timezone.utc))
        end = ensure_utc(cfg.end_utc or (start + timedelta(hours=24)))
        span_sec = max(60, int((end - start).total_seconds()))

        for _ in range(cfg.count):
            cat = self._pick_category(cfg, rng)
            src = sources[int(rng.integers(0, len(sources)))]
            profile = self.index.profiles[src.id]
            ts = start + timedelta(seconds=int(rng.integers(0, span_sec)))

            if cat == "statistical":
                yield self._generate_statistical(src, profile, ts, cfg.intensity, rng, cfg.dataset_uid)
            elif cat == "behavioural":
                yield self._generate_behavioural(src, profile, ts, cfg.intensity, rng, cfg.dataset_uid)
            elif cat == "temporal":
                yield self._generate_temporal(src, profile, start, end, cfg.intensity, rng, cfg.dataset_uid)
            else:
                yield self._generate_topology_policy(src, profile, ts, cfg.intensity, rng, cfg.dataset_uid)


def generate_anomaly_batch(
    index: TopologyTrafficIndex,
    config: AnomalyConfig,
    connections: Optional[list[NetworkConnection]] = None,
    temporal_config: Optional[TemporalConfig] = None,
) -> AnomalyGenerationSummary:
    """Generate a bounded, reproducible batch of Stage 3.3 anomalies."""
    gen = AnomalyGenerator(index, connections=connections, temporal_config=temporal_config)
    events = list(gen.iter_anomalies(config))
    counts = {cat: 0 for cat in ANOMALY_CATEGORIES}
    for ev in events:
        counts[ev.anomaly_category] = counts.get(ev.anomaly_category, 0) + 1
    return AnomalyGenerationSummary(
        events=events,
        requested_count=config.count,
        generated_count=len(events),
        category_counts=counts,
        seed=config.seed,
    )
