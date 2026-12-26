"""Validation and ground-truth separation rules for Phase 3 telemetry."""

from __future__ import annotations

from typing import Any, Mapping, Optional

from app.ml.features import FEATURE_NAMES, build_feature_dict, validate_features
from app.telemetry_engine.profiles import BehaviourProfile, validate_profile


class TelemetryValidationError(ValueError):
    """Raised when telemetry metadata, protocol/port, or leakage checks fail."""


OBSERVABLE_TELEMETRY_FIELDS: frozenset[str] = frozenset(
    {
        "event_uid",
        "timestamp",
        "source_node_id",
        "destination_node_id",
        "traffic_bytes",
        "connection_frequency",
        "failed_connections",
        "auth_failures",
        "cpu_utilization",
        "memory_utilization",
        "packet_loss_pct",
        "bytes_out_ratio",
        "duration_ms",
        "protocol",
        "destination_port",
    }
)

GROUND_TRUTH_TELEMETRY_FIELDS: frozenset[str] = frozenset(
    {
        "scenario_tag",
        "synthetic_label",
        "campaign_uid",
        "campaign_stage",
        "ground_truth_category",
        "is_policy_violation",
        "dataset_uid",
    }
)

CAMPAIGN_STAGES: tuple[str, ...] = (
    "reconnaissance",
    "recon_probe",
    "credential_access",
    "lateral_movement",
    "privilege_escalation",
    "exfiltration",
    "cleanup",
)

PROTOCOL_PORT_MAP: dict[str, frozenset[int]] = {
    "HTTPS": frozenset({443, 8443}),
    "HTTP": frozenset({80, 8080}),
    "TLS": frozenset({443, 8443, 636, 179}),
    "gRPC": frozenset({443, 8443, 9090}),
    "SSH": frozenset({22}),
    "DNS": frozenset({53}),
    "PostgreSQL": frozenset({5432}),
    "LDAP": frozenset({389, 636}),
}


def validate_protocol_port(
    protocol: str,
    destination_port: Optional[int],
    *,
    allow_none_port: bool = True,
    strict_affinity: bool = True,
) -> tuple[str, Optional[int]]:
    """Validate protocol name and optional destination port compatibility."""
    if not protocol or not isinstance(protocol, str):
        raise TelemetryValidationError("protocol must be a non-empty string")
    if protocol not in PROTOCOL_PORT_MAP:
        raise TelemetryValidationError(f"Unsupported protocol: {protocol}")

    if destination_port is None:
        if not allow_none_port:
            raise TelemetryValidationError(f"destination_port is required for protocol {protocol}")
        return protocol, None

    if isinstance(destination_port, bool) or not isinstance(destination_port, int):
        raise TelemetryValidationError(f"destination_port must be an integer, got {type(destination_port).__name__}")
    if not (1 <= destination_port <= 65535):
        raise TelemetryValidationError(f"destination_port out of range [1, 65535]: {destination_port}")

    if strict_affinity and destination_port not in PROTOCOL_PORT_MAP[protocol]:
        raise TelemetryValidationError(
            f"Port {destination_port} is not valid for protocol {protocol} "
            f"(expected one of {sorted(PROTOCOL_PORT_MAP[protocol])})"
        )
    return protocol, destination_port


def validate_campaign_metadata(
    campaign_uid: Optional[str],
    campaign_stage: Optional[str],
) -> tuple[Optional[str], Optional[str]]:
    """Validate campaign provenance fields when present."""
    if campaign_stage is not None and not campaign_uid:
        raise TelemetryValidationError("campaign_stage requires a non-empty campaign_uid")
    if campaign_uid is not None and not str(campaign_uid).strip():
        raise TelemetryValidationError("campaign_uid must be non-empty when provided")
    if campaign_stage is not None and campaign_stage not in CAMPAIGN_STAGES:
        raise TelemetryValidationError(f"Invalid campaign_stage: {campaign_stage}")
    return campaign_uid, campaign_stage


def validate_asset_pair(
    source: Any,
    destination: Any = None,
    *,
    require_destination: bool = False,
    allow_self_loop: bool = True,
) -> None:
    """Validate source and destination NetworkNode objects."""
    if source is None or getattr(source, "id", None) is None or not getattr(source, "code", None):
        raise TelemetryValidationError("Valid source asset with id and code is required")
    if require_destination and destination is None:
        raise TelemetryValidationError("Destination asset is required")
    if destination is not None:
        if getattr(destination, "id", None) is None or not getattr(destination, "code", None):
            raise TelemetryValidationError("Destination asset must have valid id and code")
        if not allow_self_loop and destination.id == source.id:
            raise TelemetryValidationError(f"Self-loop not permitted for asset {source.code}")


def assert_no_ground_truth_leakage(feature_mapping: Mapping[str, Any]) -> None:
    """Ensure ML feature dictionaries contain zero ground-truth or provenance keys."""
    keys = set(feature_mapping.keys())
    leaked = keys & GROUND_TRUTH_TELEMETRY_FIELDS
    if leaked:
        raise TelemetryValidationError(f"Ground-truth leakage detected in ML features: {sorted(leaked)}")
    unexpected = keys - set(FEATURE_NAMES)
    if unexpected:
        raise TelemetryValidationError(f"Non-observable keys detected in ML features: {sorted(unexpected)}")


def validate_telemetry_record(
    event: Any,
    *,
    source: Any = None,
    destination: Any = None,
    profile: Optional[BehaviourProfile] = None,
    strict_protocol_port: bool = False,
) -> dict[str, float]:
    """Validate a TelemetryEvent (legacy or Phase 3) and return a leakage-free ML feature dict."""
    if source is not None or destination is not None:
        validate_asset_pair(source, destination, require_destination=False)
    elif getattr(event, "source_node_id", None) is None:
        raise TelemetryValidationError("TelemetryEvent must have source_node_id")

    validate_protocol_port(
        getattr(event, "protocol", ""),
        getattr(event, "destination_port", None),
        allow_none_port=True,
        strict_affinity=strict_protocol_port,
    )
    validate_campaign_metadata(
        getattr(event, "campaign_uid", None),
        getattr(event, "campaign_stage", None),
    )
    if profile is not None:
        validate_profile(profile)

    feature_dict = build_feature_dict(event)
    validate_features(feature_dict, fill_missing=False)
    assert_no_ground_truth_leakage(feature_dict)
    return feature_dict
