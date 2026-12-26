"""Deterministic enterprise asset behaviour profiles for Phase 3 telemetry."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional

from app.ml.dataset import NODE_TYPE_PROFILES
from app.ml.features import FEATURE_BOUNDS, FEATURE_NAMES


class ProfileValidationError(ValueError):
    """Raised when a BehaviourProfile configuration is invalid."""


VALID_NODE_TYPES: frozenset[str] = frozenset({"gateway", "cloud", "server", "database", "endpoint"})
VALID_ACTIVITY_PATTERNS: frozenset[str] = frozenset({"continuous_24x7", "business_hours", "batch_scheduled"})
VALID_ZONES: frozenset[str] = frozenset({"perimeter", "cloud-fabric", "core-services", "data-vault", "workforce"})

NODE_TYPE_DEFAULT_ZONE: dict[str, str] = {
    "gateway": "perimeter",
    "cloud": "cloud-fabric",
    "server": "core-services",
    "database": "data-vault",
    "endpoint": "workforce",
}

ZONE_DEFAULT_TARGETS: dict[str, tuple[tuple[str, ...], tuple[str, ...]]] = {
    "perimeter": (("cloud-fabric", "perimeter"), ("cloud", "gateway")),
    "cloud-fabric": (("core-services", "data-vault", "cloud-fabric"), ("server", "database", "cloud")),
    "core-services": (("data-vault", "core-services", "cloud-fabric"), ("database", "server", "cloud")),
    "data-vault": (("core-services", "data-vault"), ("server", "database")),
    "workforce": (("core-services", "perimeter"), ("server", "gateway")),
}

# Role-level affinities derived from Phase 2 twin/generator.py ROLE_TEMPLATES.
ROLE_PROFILE_SPECS: dict[str, dict[str, Any]] = {
    "perimeter-firewall": {
        "protocols": ("TLS", "gRPC", "HTTPS"),
        "ports": (443, 179, 8443),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (0, 23),
        "multipliers": {"traffic_bytes": 1.15, "connection_frequency": 1.2, "failed_connections": 1.25},
    },
    "waf": {
        "protocols": ("HTTPS", "TLS"),
        "ports": (443, 8443),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (6, 22),
        "multipliers": {"traffic_bytes": 1.1, "connection_frequency": 1.15, "failed_connections": 1.3},
    },
    "vpn-concentrator": {
        "protocols": ("HTTPS", "TLS"),
        "ports": (443,),
        "activity_pattern": "business_hours",
        "peak_hours_utc": (7, 19),
        "multipliers": {"auth_failures": 1.35, "connection_frequency": 1.05},
    },
    "api-gateway": {
        "protocols": ("HTTPS", "gRPC", "TLS"),
        "ports": (443, 8443, 9090),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (6, 22),
        "multipliers": {"traffic_bytes": 1.1, "connection_frequency": 1.2},
    },
    "k8s-ingress": {
        "protocols": ("HTTPS", "gRPC", "TLS"),
        "ports": (443, 8443, 9090),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (0, 23),
        "multipliers": {"connection_frequency": 1.15, "cpu_utilization": 1.05},
    },
    "saas-connector": {
        "protocols": ("HTTPS", "TLS"),
        "ports": (443, 8443),
        "activity_pattern": "business_hours",
        "peak_hours_utc": (7, 20),
        "multipliers": {"bytes_out_ratio": 1.1},
    },
    "auth-idp": {
        "protocols": ("HTTPS", "LDAP", "gRPC"),
        "ports": (443, 389, 636, 9090),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (7, 19),
        "multipliers": {"connection_frequency": 1.2, "auth_failures": 1.4, "bytes_out_ratio": 0.8},
    },
    "erp-core": {
        "protocols": ("HTTPS", "gRPC", "PostgreSQL"),
        "ports": (443, 8443, 9090, 5432),
        "activity_pattern": "business_hours",
        "peak_hours_utc": (8, 18),
        "multipliers": {"memory_utilization": 1.1, "traffic_bytes": 1.05},
    },
    "ci-cd": {
        "protocols": ("HTTPS", "gRPC", "SSH"),
        "ports": (443, 9090, 22),
        "activity_pattern": "batch_scheduled",
        "peak_hours_utc": (1, 5),
        "multipliers": {"traffic_bytes": 1.25, "cpu_utilization": 1.2},
    },
    "telemetry-collector": {
        "protocols": ("gRPC", "HTTPS"),
        "ports": (9090, 443),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (0, 23),
        "multipliers": {"connection_frequency": 1.25, "bytes_out_ratio": 0.75},
    },
    "postgresql-primary": {
        "protocols": ("PostgreSQL", "gRPC"),
        "ports": (5432, 9090),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (7, 20),
        "multipliers": {"memory_utilization": 1.15, "bytes_out_ratio": 0.9},
    },
    "analytics-dw": {
        "protocols": ("PostgreSQL", "gRPC"),
        "ports": (5432, 9090),
        "activity_pattern": "batch_scheduled",
        "peak_hours_utc": (0, 6),
        "multipliers": {"traffic_bytes": 1.35, "memory_utilization": 1.2},
    },
    "secret-vault": {
        "protocols": ("HTTPS", "gRPC"),
        "ports": (443, 8443, 9090),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (0, 23),
        "multipliers": {"traffic_bytes": 0.65, "auth_failures": 0.7},
    },
    "developer-workstation": {
        "protocols": ("HTTPS", "SSH", "DNS"),
        "ports": (443, 22, 53),
        "activity_pattern": "business_hours",
        "peak_hours_utc": (8, 19),
        "multipliers": {"traffic_bytes": 1.2, "connection_frequency": 1.15},
    },
    "finance-terminal": {
        "protocols": ("HTTPS", "DNS"),
        "ports": (443, 53),
        "activity_pattern": "business_hours",
        "peak_hours_utc": (8, 17),
        "multipliers": {"traffic_bytes": 0.85, "bytes_out_ratio": 0.85},
    },
    "soc-console": {
        "protocols": ("HTTPS", "SSH", "DNS"),
        "ports": (443, 22, 53),
        "activity_pattern": "continuous_24x7",
        "peak_hours_utc": (0, 23),
        "multipliers": {"connection_frequency": 1.25},
    },
    "executive-laptop": {
        "protocols": ("HTTPS", "TLS", "DNS"),
        "ports": (443, 53),
        "activity_pattern": "business_hours",
        "peak_hours_utc": (8, 18),
        "multipliers": {"traffic_bytes": 0.8, "connection_frequency": 0.9},
    },
}

NODE_TYPE_DEFAULT_AFFINITY: dict[str, tuple[tuple[str, ...], tuple[int, ...], str, tuple[int, int]]] = {
    "gateway": (("HTTPS", "TLS", "gRPC"), (443, 8443, 179), "continuous_24x7", (0, 23)),
    "cloud": (("HTTPS", "gRPC", "TLS"), (443, 8443, 9090), "continuous_24x7", (6, 22)),
    "server": (("HTTPS", "gRPC", "PostgreSQL"), (443, 9090, 5432), "continuous_24x7", (7, 20)),
    "database": (("PostgreSQL", "gRPC"), (5432, 9090), "continuous_24x7", (6, 22)),
    "endpoint": (("HTTPS", "DNS", "SSH"), (443, 53, 22), "business_hours", (8, 18)),
}

DEPARTMENT_MODIFIERS: dict[str, dict[str, float]] = {
    "DEPT-SEC": {"connection_frequency": 1.15, "failed_connections": 1.1},
    "DEPT-IAM": {"auth_failures": 1.2, "connection_frequency": 1.1},
    "DEPT-OPS": {"traffic_bytes": 1.1, "cpu_utilization": 1.05},
    "DEPT-ENG": {"traffic_bytes": 1.15, "cpu_utilization": 1.1},
    "DEPT-FIN": {"bytes_out_ratio": 0.9, "traffic_bytes": 0.95},
    "DEPT-EXEC": {"traffic_bytes": 0.85, "connection_frequency": 0.9},
}


@dataclass(frozen=True)
class BehaviourProfile:
    """Deterministic behavioural profile for a digital twin asset."""

    profile_id: str
    node_type: str
    service_role: str
    department_code: Optional[str]
    zone_code: str
    protocol_affinities: tuple[str, ...]
    port_affinities: tuple[int, ...]
    expected_target_zones: tuple[str, ...]
    expected_target_types: tuple[str, ...]
    activity_pattern: str
    peak_hours_utc: tuple[int, int]
    feature_baselines: dict[str, tuple[float, float]]


def validate_profile(profile: BehaviourProfile) -> BehaviourProfile:
    """Validate that a BehaviourProfile has consistent affinities, bounds, and schedule."""
    if not profile.profile_id.strip():
        raise ProfileValidationError("profile_id must be non-empty")
    if profile.node_type not in VALID_NODE_TYPES:
        raise ProfileValidationError(f"Unsupported node_type: {profile.node_type}")
    if profile.zone_code not in VALID_ZONES:
        raise ProfileValidationError(f"Unsupported zone_code: {profile.zone_code}")
    if profile.activity_pattern not in VALID_ACTIVITY_PATTERNS:
        raise ProfileValidationError(f"Unsupported activity_pattern: {profile.activity_pattern}")
    if not profile.protocol_affinities:
        raise ProfileValidationError("protocol_affinities must not be empty")
    if not profile.port_affinities:
        raise ProfileValidationError("port_affinities must not be empty")
    for port in profile.port_affinities:
        if not (1 <= port <= 65535):
            raise ProfileValidationError(f"Invalid port in port_affinities: {port}")
    start_hr, end_hr = profile.peak_hours_utc
    if not (0 <= start_hr <= 23 and 0 <= end_hr <= 23):
        raise ProfileValidationError(f"peak_hours_utc must be in 0..23, got {profile.peak_hours_utc}")
    for fname in FEATURE_NAMES:
        if fname not in profile.feature_baselines:
            raise ProfileValidationError(f"Missing baseline for feature: {fname}")
        mean, std = profile.feature_baselines[fname]
        lo, hi = FEATURE_BOUNDS[fname]
        if not (lo <= mean <= hi):
            raise ProfileValidationError(f"Baseline mean for {fname} ({mean}) out of bounds [{lo}, {hi}]")
        if std < 0.0:
            raise ProfileValidationError(f"Baseline std for {fname} must be >= 0, got {std}")
    return profile


def resolve_node_profile(
    node: Any,
    *,
    department_code: Optional[str] = None,
    zone_code: Optional[str] = None,
) -> BehaviourProfile:
    """Deterministically resolve the BehaviourProfile for a NetworkNode."""
    node_type = getattr(node, "node_type", "server") or "server"
    if node_type not in VALID_NODE_TYPES:
        node_type = "server"

    roles = list(getattr(node, "service_roles", None) or [])
    matched_role = next((r for r in roles if r in ROLE_PROFILE_SPECS), None)
    primary_role = matched_role or (roles[0] if roles else f"default-{node_type}")

    resolved_zone = zone_code or NODE_TYPE_DEFAULT_ZONE[node_type]
    if resolved_zone not in VALID_ZONES:
        resolved_zone = NODE_TYPE_DEFAULT_ZONE[node_type]

    if matched_role:
        spec = ROLE_PROFILE_SPECS[matched_role]
        protocols = tuple(spec["protocols"])
        ports = tuple(spec["ports"])
        activity_pattern = spec["activity_pattern"]
        peak_hours = tuple(spec["peak_hours_utc"])
        role_mults = spec.get("multipliers", {})
    else:
        protocols, ports, activity_pattern, peak_hours = NODE_TYPE_DEFAULT_AFFINITY[node_type]
        role_mults = {}

    dept_mults = DEPARTMENT_MODIFIERS.get(department_code or "", {})
    base_table = NODE_TYPE_PROFILES.get(node_type, NODE_TYPE_PROFILES["server"])

    baselines: dict[str, tuple[float, float]] = {}
    for fname in FEATURE_NAMES:
        base_mean, base_std = base_table[fname]
        mult = float(role_mults.get(fname, 1.0)) * float(dept_mults.get(fname, 1.0))
        lo, hi = FEATURE_BOUNDS[fname]
        adjusted_mean = min(hi, max(lo, round(base_mean * mult, 4)))
        adjusted_std = round(base_std * max(0.5, mult), 4)
        baselines[fname] = (adjusted_mean, adjusted_std)

    target_zones, target_types = ZONE_DEFAULT_TARGETS[resolved_zone]
    profile_id = f"{node_type}:{primary_role}:{department_code or 'NONE'}:{resolved_zone}"

    profile = BehaviourProfile(
        profile_id=profile_id,
        node_type=node_type,
        service_role=primary_role,
        department_code=department_code,
        zone_code=resolved_zone,
        protocol_affinities=protocols,
        port_affinities=ports,
        expected_target_zones=target_zones,
        expected_target_types=target_types,
        activity_pattern=activity_pattern,
        peak_hours_utc=peak_hours,
        feature_baselines=baselines,
    )
    return validate_profile(profile)
