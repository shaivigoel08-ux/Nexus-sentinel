"""Stateful, topology-aware multi-stage synthetic attack campaign engine (Stage 3.4)."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from enum import Enum
from typing import Iterator, Optional, Sequence

import numpy as np

from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES
from app.models.sentinel import NetworkConnection, NetworkNode
from app.telemetry_engine.anomalies import (
    ANOMALY_CATEGORIES,
    SEVERITY_LEVELS,
    AnomalyGenerator,
    _baseline_features_for_profile,
    _pick_valid_proto_port,
)
from app.telemetry_engine.distributions import (
    sample_beta_bounded,
    sample_clipped_pareto,
    sample_lognormal_from_mean_std,
    sample_negative_binomial,
    sample_poisson,
)
from app.telemetry_engine.normal import MAX_NORMAL_BATCH_SIZE, TopologyTrafficIndex
from app.telemetry_engine.temporal import ensure_utc
from app.telemetry_engine.validation import (
    CAMPAIGN_STAGES,
    assert_no_ground_truth_leakage,
    validate_campaign_metadata,
)


class CampaignConfigError(ValueError):
    """Raised when CampaignDefinition or CampaignConfig is invalid."""


class CampaignState(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    INTERRUPTED = "interrupted"
    FAILED = "failed"


@dataclass(frozen=True)
class CampaignStage:
    """Configuration for a single stage in a multi-stage synthetic campaign."""

    stage_id: str
    category: str
    min_events: int
    max_events: int
    delay_seconds: int
    duration_seconds: int
    anomaly_category: str
    ground_truth_category: str
    severity: str
    requires_path: bool = False

    def validate(self) -> "CampaignStage":
        if self.stage_id not in CAMPAIGN_STAGES:
            raise CampaignConfigError(f"Unsupported campaign stage_id: {self.stage_id}")
        if self.min_events < 1 or self.max_events < self.min_events:
            raise CampaignConfigError(f"Invalid event bounds ({self.min_events}, {self.max_events}) for {self.stage_id}")
        if self.delay_seconds < 0 or self.duration_seconds < 1:
            raise CampaignConfigError(f"Invalid timing ({self.delay_seconds}, {self.duration_seconds}) for {self.stage_id}")
        if self.anomaly_category not in ANOMALY_CATEGORIES:
            raise CampaignConfigError(f"Unsupported anomaly_category: {self.anomaly_category}")
        if self.severity not in SEVERITY_LEVELS:
            raise CampaignConfigError(f"Unsupported severity: {self.severity}")
        return self


@dataclass(frozen=True)
class CampaignDefinition:
    """Definition of a multi-stage synthetic attack campaign scenario."""

    scenario_id: str
    name: str
    description: str
    stages: tuple[CampaignStage, ...]

    def validate(self) -> "CampaignDefinition":
        if not self.scenario_id.strip() or not self.name.strip():
            raise CampaignConfigError("scenario_id and name must be non-empty")
        if not self.stages:
            raise CampaignConfigError("CampaignDefinition must contain at least one stage")
        for stage in self.stages:
            stage.validate()
        return self


CAMPAIGN_DEFINITIONS: dict[str, CampaignDefinition] = {
    "credential_campaign": CampaignDefinition(
        scenario_id="credential_campaign",
        name="Credential Harvesting & Escalation",
        description="Reconnaissance probing followed by credential spraying and privilege abuse.",
        stages=(
            CampaignStage("reconnaissance", "discovery", 2, 3, 0, 120, "behavioural", "campaign_reconnaissance", "low"),
            CampaignStage("credential_access", "credential_abuse", 3, 5, 30, 180, "statistical", "campaign_credential_access", "high"),
            CampaignStage("privilege_escalation", "privilege_abuse", 2, 3, 45, 150, "behavioural", "campaign_privilege_escalation", "critical"),
        ),
    ),
    "lateral_movement_campaign": CampaignDefinition(
        scenario_id="lateral_movement_campaign",
        name="Topology-Constrained Lateral Movement",
        description="Reconnaissance, credential compromise, and lateral traversal along reachable paths.",
        stages=(
            CampaignStage("reconnaissance", "discovery", 2, 3, 0, 90, "behavioural", "campaign_reconnaissance", "low"),
            CampaignStage("credential_access", "credential_abuse", 2, 4, 20, 120, "statistical", "campaign_credential_access", "medium"),
            CampaignStage("lateral_movement", "lateral_traversal", 2, 4, 30, 180, "topology_policy", "campaign_lateral_movement", "high", requires_path=True),
        ),
    ),
    "data_exfiltration_campaign": CampaignDefinition(
        scenario_id="data_exfiltration_campaign",
        name="Targeted Data Exfiltration",
        description="Reconnaissance, lateral reach to data vault, high-volume exfiltration, and cleanup.",
        stages=(
            CampaignStage("reconnaissance", "discovery", 2, 3, 0, 90, "behavioural", "campaign_reconnaissance", "low"),
            CampaignStage("lateral_movement", "lateral_traversal", 2, 3, 25, 150, "topology_policy", "campaign_lateral_movement", "high", requires_path=True),
            CampaignStage("exfiltration", "data_exfiltration", 3, 5, 40, 240, "statistical", "campaign_exfiltration", "critical", requires_path=True),
            CampaignStage("cleanup", "anti_forensics", 1, 2, 20, 60, "temporal", "campaign_cleanup", "medium"),
        ),
    ),
    "multi_stage_apt_campaign": CampaignDefinition(
        scenario_id="multi_stage_apt_campaign",
        name="Full Multi-Stage Enterprise Intrusion",
        description="Six-stage campaign from reconnaissance through exfiltration and cleanup.",
        stages=(
            CampaignStage("reconnaissance", "discovery", 2, 3, 0, 90, "behavioural", "campaign_reconnaissance", "low"),
            CampaignStage("credential_access", "credential_abuse", 2, 4, 20, 120, "statistical", "campaign_credential_access", "high"),
            CampaignStage("lateral_movement", "lateral_traversal", 2, 4, 30, 150, "topology_policy", "campaign_lateral_movement", "high", requires_path=True),
            CampaignStage("privilege_escalation", "privilege_abuse", 2, 3, 30, 120, "behavioural", "campaign_privilege_escalation", "critical"),
            CampaignStage("exfiltration", "data_exfiltration", 2, 4, 40, 180, "statistical", "campaign_exfiltration", "critical", requires_path=True),
            CampaignStage("cleanup", "anti_forensics", 1, 2, 20, 60, "temporal", "campaign_cleanup", "medium"),
        ),
    ),
}


@dataclass(frozen=True)
class CampaignConfig:
    """Validated configuration for generating a stateful synthetic campaign."""

    scenario_id: str = "multi_stage_apt_campaign"
    campaign_uid: Optional[str] = None
    source_node_id: Optional[int] = None
    target_node_id: Optional[int] = None
    seed: int = 42
    start_utc: Optional[datetime] = None
    max_events: int = 100
    max_duration_seconds: Optional[int] = None
    stop_after_stage: Optional[str] = None
    intensity: float = 1.8
    dataset_uid: Optional[str] = None
    custom_definition: Optional[CampaignDefinition] = None

    def validate(self) -> "CampaignConfig":
        if self.custom_definition is not None:
            self.custom_definition.validate()
        elif self.scenario_id not in CAMPAIGN_DEFINITIONS:
            raise CampaignConfigError(f"Unknown campaign scenario_id: {self.scenario_id}")
        if self.seed < 0:
            raise CampaignConfigError(f"seed must be >= 0, got {self.seed}")
        if self.max_events < 1 or self.max_events > MAX_NORMAL_BATCH_SIZE:
            raise CampaignConfigError(f"max_events must be in [1, {MAX_NORMAL_BATCH_SIZE}], got {self.max_events}")
        if not (0.5 <= self.intensity <= 5.0):
            raise CampaignConfigError(f"intensity must be in [0.5, 5.0], got {self.intensity}")
        if self.max_duration_seconds is not None and self.max_duration_seconds < 1:
            raise CampaignConfigError("max_duration_seconds must be >= 1")
        if self.stop_after_stage is not None and self.stop_after_stage not in CAMPAIGN_STAGES:
            raise CampaignConfigError(f"Invalid stop_after_stage: {self.stop_after_stage}")
        return self


@dataclass(frozen=True)
class GeneratedCampaignEvent:
    """Single synthetic event within a stateful multi-stage campaign."""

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

    # Campaign & ground-truth metadata (isolated from ML FEATURE_NAMES; no ML score/confidence)
    campaign_uid: str
    campaign_stage: str
    ground_truth_category: str
    anomaly_category: str
    ground_truth_severity: str
    generator_intensity: float
    scenario_tag: str
    synthetic_label: str = "anomalous"
    is_policy_violation: bool = False
    attempted_only: bool = False
    path_status: str = "permitted"
    dataset_uid: Optional[str] = None


@dataclass(frozen=True)
class GeneratedCampaign:
    campaign_uid: str
    scenario_id: str
    state: CampaignState
    state_history: list[CampaignState]
    source_node_id: int
    source_code: str
    target_node_id: Optional[int]
    target_code: Optional[str]
    completed_stages: list[str]
    failure_reason: Optional[str]
    events: list[GeneratedCampaignEvent]
    seed: int


@dataclass(frozen=True)
class CampaignGenerationSummary:
    campaigns: list[GeneratedCampaign]
    total_events: int
    state_counts: dict[str, int]
    seed: int


def _is_active_node(node: NetworkNode) -> bool:
    return getattr(node, "status", "healthy") != "isolated" and getattr(node, "lifecycle_status", "active") == "active"


def _find_effective_path(
    nodes_by_id: dict[int, NetworkNode],
    connections: Sequence[NetworkConnection],
    src_id: int,
    dst_id: int,
    max_hops: int = 6,
) -> tuple[Optional[list[tuple[NetworkConnection, NetworkNode, NetworkNode]]], Optional[str]]:
    """Bounded BFS over active, unblocked edges; returns (edge_steps, failure_reason)."""
    src = nodes_by_id.get(src_id)
    dst = nodes_by_id.get(dst_id)
    if src is None or dst is None:
        return None, "Source or target node missing from topology"
    if not _is_active_node(src) or not _is_active_node(dst):
        return None, "Source or target asset is isolated or inactive"
    if src_id == dst_id:
        return [], None

    adj: dict[int, list[tuple[int, NetworkConnection]]] = {}
    for conn in connections:
        if not getattr(conn, "active", True) or getattr(conn, "enforcement_state", "unblocked") == "blocked":
            continue
        s = nodes_by_id.get(conn.source_id)
        d = nodes_by_id.get(conn.target_id)
        if s is None or d is None or not (_is_active_node(s) and _is_active_node(d)):
            continue
        adj.setdefault(conn.source_id, []).append((conn.target_id, conn))
        if getattr(conn, "direction", "unidirectional") == "bidirectional":
            adj.setdefault(conn.target_id, []).append((conn.source_id, conn))

    queue: deque[tuple[int, list[tuple[NetworkConnection, NetworkNode, NetworkNode]]]] = deque([(src_id, [])])
    visited = {src_id}
    while queue:
        cur, path = queue.popleft()
        if len(path) >= max_hops:
            continue
        for nxt_id, conn in adj.get(cur, []):
            step = (conn, nodes_by_id[cur], nodes_by_id[nxt_id])
            new_path = path + [step]
            if nxt_id == dst_id:
                return new_path, None
            if nxt_id not in visited:
                visited.add(nxt_id)
                queue.append((nxt_id, new_path))

    return None, f"No effective path within {max_hops} hops from {src.code} to {dst.code}"


class CampaignGenerator:
    """Stateful, reproducible multi-stage synthetic attack campaign generator."""

    def __init__(
        self,
        index: TopologyTrafficIndex,
        connections: Optional[Sequence[NetworkConnection]] = None,
    ) -> None:
        self.index = index
        self.connections = list(connections or [])
        self.anomaly_helper = AnomalyGenerator(index, connections=self.connections)

    def _stage_features(
        self,
        stage: CampaignStage,
        src: NetworkNode,
        intensity: float,
        rng: np.random.Generator,
    ) -> tuple[dict[str, float], str, int, float]:
        profile = self.index.profiles[src.id]
        features = _baseline_features_for_profile(profile, rng)
        proto, port = _pick_valid_proto_port(rng, profile.protocol_affinities)

        if stage.stage_id in ("reconnaissance", "recon_probe"):
            cf_mean, cf_std = profile.feature_baselines["connection_frequency"]
            features["connection_frequency"] = sample_poisson(rng, min(2000.0, cf_mean + 2.5 * cf_std * intensity), lo=0.0, hi=2000.0)
            features["failed_connections"] = sample_negative_binomial(rng, 4.0 * intensity, dispersion=1.8, lo=0.0, hi=500.0)
            proto, port = _pick_valid_proto_port(rng, ("HTTPS", "SSH", "DNS"))
        elif stage.stage_id == "credential_access":
            features["auth_failures"] = sample_negative_binomial(rng, 14.0 * intensity, dispersion=1.4, lo=0.0, hi=500.0)
            features["failed_connections"] = sample_negative_binomial(rng, 8.0 * intensity, dispersion=1.5, lo=0.0, hi=500.0)
            proto, port = _pick_valid_proto_port(rng, ("LDAP", "HTTPS", "SSH"))
        elif stage.stage_id == "lateral_movement":
            features["connection_frequency"] = sample_poisson(rng, min(2000.0, 55.0 * intensity), lo=0.0, hi=2000.0)
            features["auth_failures"] = sample_negative_binomial(rng, 4.0 * intensity, dispersion=1.6, lo=0.0, hi=500.0)
            proto, port = _pick_valid_proto_port(rng, ("SSH", "gRPC", "PostgreSQL"))
        elif stage.stage_id == "privilege_escalation":
            features["cpu_utilization"] = sample_beta_bounded(rng, min(97.0, 68.0 + 10.0 * intensity), 6.0, lo=0.0, hi=100.0)
            features["auth_failures"] = sample_negative_binomial(rng, 6.0 * intensity, dispersion=1.6, lo=0.0, hi=500.0)
        elif stage.stage_id == "exfiltration":
            tb_mean, _ = profile.feature_baselines["traffic_bytes"]
            features["traffic_bytes"] = sample_clipped_pareto(rng, max(1.0, tb_mean * 4.5 * intensity), alpha=1.7, lo=0.0, hi=FEATURE_BOUNDS["traffic_bytes"][1])
            features["bytes_out_ratio"] = sample_beta_bounded(rng, min(0.98, 0.72 + 0.08 * intensity), 0.04, lo=0.0, hi=1.0)
            proto, port = _pick_valid_proto_port(rng, ("HTTPS", "TLS", "PostgreSQL"))
        elif stage.stage_id == "cleanup":
            features["packet_loss_pct"] = sample_beta_bounded(rng, min(35.0, 4.0 * intensity), 1.5, lo=0.0, hi=100.0)
            features["failed_connections"] = sample_negative_binomial(rng, 3.0 * intensity, dispersion=2.0, lo=0.0, hi=500.0)

        cleaned = {k: round(float(np.clip(features[k], FEATURE_BOUNDS[k][0], FEATURE_BOUNDS[k][1])), 4) for k in FEATURE_NAMES}
        assert_no_ground_truth_leakage(cleaned)
        dur = round(sample_lognormal_from_mean_std(rng, 220.0 * intensity, 80.0, lo=10.0, hi=60_000.0), 2)
        return cleaned, proto, port, dur

    def _find_direct_blocked_edge(self, src_id: int, dst_id: Optional[int]) -> Optional[NetworkConnection]:
        for conn in self.connections:
            if dst_id is not None and not (
                (conn.source_id == src_id and conn.target_id == dst_id)
                or (getattr(conn, "direction", "unidirectional") == "bidirectional" and conn.source_id == dst_id and conn.target_id == src_id)
            ):
                continue
            if not getattr(conn, "active", True) or getattr(conn, "enforcement_state", "unblocked") == "blocked" or getattr(conn, "policy_status", "unclassified") == "prohibited":
                return conn
        return None

    def generate_campaign(self, config: CampaignConfig) -> GeneratedCampaign:
        cfg = config.validate()
        defn = cfg.custom_definition or CAMPAIGN_DEFINITIONS[cfg.scenario_id]
        rng = np.random.Generator(np.random.PCG64(cfg.seed))

        all_ids = sorted(self.index.nodes_by_id.keys())
        if not all_ids:
            raise CampaignConfigError("Topology contains no nodes")

        src_id = cfg.source_node_id if cfg.source_node_id is not None else all_ids[int(rng.integers(0, len(all_ids)))]
        if src_id not in self.index.nodes_by_id:
            raise CampaignConfigError(f"Unknown source_node_id: {src_id}")
        src_node = self.index.nodes_by_id[src_id]

        dst_id = cfg.target_node_id
        if dst_id is None:
            candidates = [nid for nid in all_ids if nid != src_id]
            dst_id = candidates[int(rng.integers(0, len(candidates)))] if candidates else src_id
        if dst_id not in self.index.nodes_by_id:
            raise CampaignConfigError(f"Unknown target_node_id: {dst_id}")
        dst_node = self.index.nodes_by_id[dst_id]

        campaign_uid = cfg.campaign_uid or f"CMP-{cfg.seed:06d}-{src_id}-{dst_id}"
        start_ts = ensure_utc(cfg.start_utc or datetime(2026, 1, 5, 14, 0, tzinfo=timezone.utc))

        state_history: list[CampaignState] = [CampaignState.PENDING, CampaignState.RUNNING]
        events: list[GeneratedCampaignEvent] = []
        completed_stages: list[str] = []

        # Isolated asset check
        if not _is_active_node(src_node) or not _is_active_node(dst_node):
            state_history.append(CampaignState.FAILED)
            return GeneratedCampaign(
                campaign_uid=campaign_uid,
                scenario_id=defn.scenario_id,
                state=CampaignState.FAILED,
                state_history=state_history,
                source_node_id=src_node.id,
                source_code=src_node.code,
                target_node_id=dst_node.id,
                target_code=dst_node.code,
                completed_stages=[],
                failure_reason=f"Asset isolated or inactive ({src_node.code} -> {dst_node.code})",
                events=[],
                seed=cfg.seed,
            )

        effective_path, path_failure = _find_effective_path(self.index.nodes_by_id, self.connections, src_node.id, dst_node.id)
        cur_ts = start_ts
        final_state = CampaignState.COMPLETED
        failure_reason: Optional[str] = None

        for stage in defn.stages:
            if len(events) >= cfg.max_events:
                final_state = CampaignState.INTERRUPTED
                failure_reason = "Reached max_events bound"
                break

            cur_ts = cur_ts + timedelta(seconds=max(1, stage.delay_seconds))
            if cfg.max_duration_seconds is not None and (cur_ts - start_ts).total_seconds() > cfg.max_duration_seconds:
                final_state = CampaignState.INTERRUPTED
                failure_reason = "Reached max_duration_seconds constraint"
                break

            if stage.requires_path and effective_path is None:
                blocked_conn = self._find_direct_blocked_edge(src_node.id, dst_node.id)
                features, proto, port, dur = self._stage_features(stage, src_node, cfg.intensity, rng)
                validate_campaign_metadata(campaign_uid, stage.stage_id)
                events.append(
                    GeneratedCampaignEvent(
                        timestamp=cur_ts,
                        source_node_id=src_node.id,
                        source_code=src_node.code,
                        destination_node_id=dst_node.id,
                        destination_code=dst_node.code,
                        connection_id=blocked_conn.id if blocked_conn else None,
                        protocol=proto,
                        destination_port=port,
                        duration_ms=dur,
                        features=features,
                        campaign_uid=campaign_uid,
                        campaign_stage=stage.stage_id,
                        ground_truth_category=stage.ground_truth_category,
                        anomaly_category=stage.anomaly_category,
                        ground_truth_severity=stage.severity,
                        generator_intensity=cfg.intensity,
                        scenario_tag=defn.scenario_id,
                        is_policy_violation=True,
                        attempted_only=True,
                        path_status="blocked_attempt" if blocked_conn else "no_path",
                        dataset_uid=cfg.dataset_uid,
                    )
                )
                final_state = CampaignState.FAILED
                failure_reason = path_failure or "No reachable path for stage"
                break

            n_events = int(rng.integers(stage.min_events, stage.max_events + 1))
            step_sec = max(1.0, stage.duration_seconds / max(1, n_events))

            for idx in range(n_events):
                if len(events) >= cfg.max_events:
                    final_state = CampaignState.INTERRUPTED
                    failure_reason = "Reached max_events bound"
                    break
                cur_ts = cur_ts + timedelta(seconds=max(1, int(round(step_sec * float(rng.uniform(0.5, 1.3))))))
                if cfg.max_duration_seconds is not None and (cur_ts - start_ts).total_seconds() > cfg.max_duration_seconds:
                    final_state = CampaignState.INTERRUPTED
                    failure_reason = "Reached max_duration_seconds constraint"
                    break

                hop_conn: Optional[NetworkConnection] = None
                hop_src = src_node
                hop_dst = dst_node
                path_status = "permitted"
                is_violation = False
                attempted = False

                if stage.requires_path and effective_path:
                    hop_conn, hop_src, hop_dst = effective_path[idx % len(effective_path)]
                    p_stat = getattr(hop_conn, "policy_status", "unclassified")
                    if p_stat == "prohibited":
                        path_status = "prohibited_attempt"
                        is_violation = True
                        attempted = True
                    elif p_stat == "restricted":
                        path_status = "restricted"

                features, proto, port, dur = self._stage_features(stage, hop_src, cfg.intensity, rng)
                validate_campaign_metadata(campaign_uid, stage.stage_id)
                events.append(
                    GeneratedCampaignEvent(
                        timestamp=cur_ts,
                        source_node_id=hop_src.id,
                        source_code=hop_src.code,
                        destination_node_id=hop_dst.id,
                        destination_code=hop_dst.code,
                        connection_id=hop_conn.id if hop_conn else None,
                        protocol=proto,
                        destination_port=port,
                        duration_ms=dur,
                        features=features,
                        campaign_uid=campaign_uid,
                        campaign_stage=stage.stage_id,
                        ground_truth_category=stage.ground_truth_category,
                        anomaly_category=stage.anomaly_category,
                        ground_truth_severity=stage.severity,
                        generator_intensity=cfg.intensity,
                        scenario_tag=defn.scenario_id,
                        is_policy_violation=is_violation,
                        attempted_only=attempted,
                        path_status=path_status,
                        dataset_uid=cfg.dataset_uid,
                    )
                )

            if final_state != CampaignState.COMPLETED:
                break

            completed_stages.append(stage.stage_id)
            if cfg.stop_after_stage == stage.stage_id and stage != defn.stages[-1]:
                final_state = CampaignState.INTERRUPTED
                failure_reason = f"Stopped after stage '{stage.stage_id}'"
                break

        state_history.append(final_state)
        return GeneratedCampaign(
            campaign_uid=campaign_uid,
            scenario_id=defn.scenario_id,
            state=final_state,
            state_history=state_history,
            source_node_id=src_node.id,
            source_code=src_node.code,
            target_node_id=dst_node.id,
            target_code=dst_node.code,
            completed_stages=completed_stages,
            failure_reason=failure_reason,
            events=events,
            seed=cfg.seed,
        )

    def iter_campaign_events(self, configs: Sequence[CampaignConfig]) -> Iterator[GeneratedCampaignEvent]:
        """Incrementally stream campaign events across multiple configs without unbounded memory."""
        for cfg in configs:
            campaign = self.generate_campaign(cfg)
            for ev in campaign.events:
                yield ev


def generate_campaign_batch(
    index: TopologyTrafficIndex,
    configs: Sequence[CampaignConfig],
    connections: Optional[Sequence[NetworkConnection]] = None,
) -> CampaignGenerationSummary:
    """Generate a bounded batch of stateful synthetic campaigns."""
    if not configs:
        raise CampaignConfigError("configs must not be empty")
    gen = CampaignGenerator(index, connections=connections)
    campaigns = [gen.generate_campaign(c) for c in configs]
    state_counts = {s.value: 0 for s in CampaignState}
    total_events = 0
    for c in campaigns:
        state_counts[c.state.value] += 1
        total_events += len(c.events)
    return CampaignGenerationSummary(
        campaigns=campaigns,
        total_events=total_events,
        state_counts=state_counts,
        seed=configs[0].seed,
    )
