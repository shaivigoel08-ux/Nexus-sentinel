"""Feature schema, validation and extraction from synthetic telemetry."""

from __future__ import annotations

import math
from typing import Any, Mapping

import numpy as np

FEATURE_NAMES: tuple[str, ...] = (
    "traffic_bytes",
    "connection_frequency",
    "failed_connections",
    "auth_failures",
    "cpu_utilization",
    "memory_utilization",
    "packet_loss_pct",
    "bytes_out_ratio",
)

# Realistic bounds for the synthetic demonstration environment.
FEATURE_BOUNDS: dict[str, tuple[float, float]] = {
    "traffic_bytes": (0.0, 500_000_000.0),
    "connection_frequency": (0.0, 2_000.0),
    "failed_connections": (0.0, 500.0),
    "auth_failures": (0.0, 500.0),
    "cpu_utilization": (0.0, 100.0),
    "memory_utilization": (0.0, 100.0),
    "packet_loss_pct": (0.0, 100.0),
    "bytes_out_ratio": (0.0, 1.0),
}

FEATURE_LABELS: dict[str, str] = {
    "traffic_bytes": "Traffic volume (bytes)",
    "connection_frequency": "Connection frequency",
    "failed_connections": "Failed connections",
    "auth_failures": "Authentication failures",
    "cpu_utilization": "CPU utilization (%)",
    "memory_utilization": "Memory utilization (%)",
    "packet_loss_pct": "Packet loss (%)",
    "bytes_out_ratio": "Outbound byte ratio",
}


class FeatureValidationError(ValueError):
    """Raised when telemetry features are missing or invalid."""


def validate_features(raw: Mapping[str, Any], fill_missing: bool = False) -> dict[str, float]:
    """Coerce, validate and bound telemetry features deterministically."""
    cleaned: dict[str, float] = {}
    for name in FEATURE_NAMES:
        value = raw.get(name, None)
        if value is None or (isinstance(value, float) and (math.isnan(value) or math.isinf(value))):
            if fill_missing:
                lo, hi = FEATURE_BOUNDS[name]
                value = lo
            else:
                raise FeatureValidationError(f"Missing or non-finite feature: {name}")
        try:
            numeric = float(value)
        except (TypeError, ValueError) as exc:
            if fill_missing:
                numeric = FEATURE_BOUNDS[name][0]
            else:
                raise FeatureValidationError(f"Invalid numeric feature: {name}") from exc
        if not math.isfinite(numeric):
            if fill_missing:
                numeric = FEATURE_BOUNDS[name][0]
            else:
                raise FeatureValidationError(f"Non-finite feature: {name}")
        lo, hi = FEATURE_BOUNDS[name]
        cleaned[name] = float(np.clip(numeric, lo, hi))
    return cleaned


def features_to_matrix(rows: list[Mapping[str, Any]], fill_missing: bool = False) -> np.ndarray:
    if not rows:
        return np.empty((0, len(FEATURE_NAMES)), dtype=float)
    return np.array(
        [[validate_features(row, fill_missing=fill_missing)[name] for name in FEATURE_NAMES] for row in rows],
        dtype=float,
    )


def build_feature_dict(event: Any) -> dict[str, float]:
    """Extract the feature vector from a TelemetryEvent ORM instance."""
    return validate_features(
        {name: getattr(event, name, None) for name in FEATURE_NAMES}, fill_missing=True
    )
