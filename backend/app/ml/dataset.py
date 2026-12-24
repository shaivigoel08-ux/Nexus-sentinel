"""Reproducible synthetic cybersecurity telemetry dataset generator."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional

import numpy as np

from app.ml.features import FEATURE_NAMES, FEATURE_BOUNDS

CATEGORIES: tuple[str, ...] = (
    "unusual_traffic_volume",
    "suspicious_auth_activity",
    "unexpected_connection_frequency",
    "abnormal_resource_utilization",
    "abnormal_packet_loss",
)

SCENARIO_TO_CATEGORY: dict[str, str] = {
    "credential_storm": "suspicious_auth_activity",
    "exfiltration_surge": "unusual_traffic_volume",
    "resource_hijack": "abnormal_resource_utilization",
    "network_flood": "unexpected_connection_frequency",
    "packet_loss_anomaly": "abnormal_packet_loss",
}

# Per node-type baseline means and stds for realistic normal behavior.
NODE_TYPE_PROFILES: dict[str, dict[str, tuple[float, float]]] = {
    "gateway": {
        "traffic_bytes": (6.4e6, 1.3e6),
        "connection_frequency": (54.0, 11.0),
        "failed_connections": (1.8, 1.1),
        "auth_failures": (0.7, 0.6),
        "cpu_utilization": (44.0, 8.0),
        "memory_utilization": (48.0, 8.0),
        "packet_loss_pct": (0.5, 0.3),
        "bytes_out_ratio": (0.42, 0.08),
    },
    "server": {
        "traffic_bytes": (4.2e6, 0.95e6),
        "connection_frequency": (38.0, 8.5),
        "failed_connections": (1.4, 0.9),
        "auth_failures": (0.6, 0.5),
        "cpu_utilization": (42.0, 9.0),
        "memory_utilization": (46.0, 9.0),
        "packet_loss_pct": (0.4, 0.25),
        "bytes_out_ratio": (0.34, 0.08),
    },
    "database": {
        "traffic_bytes": (3.1e6, 0.75e6),
        "connection_frequency": (28.0, 6.5),
        "failed_connections": (1.0, 0.7),
        "auth_failures": (0.4, 0.4),
        "cpu_utilization": (39.0, 8.0),
        "memory_utilization": (57.0, 8.0),
        "packet_loss_pct": (0.25, 0.2),
        "bytes_out_ratio": (0.22, 0.06),
    },
    "cloud": {
        "traffic_bytes": (5.5e6, 1.2e6),
        "connection_frequency": (46.0, 10.0),
        "failed_connections": (1.6, 1.0),
        "auth_failures": (0.8, 0.6),
        "cpu_utilization": (46.0, 10.0),
        "memory_utilization": (51.0, 9.0),
        "packet_loss_pct": (0.45, 0.3),
        "bytes_out_ratio": (0.40, 0.09),
    },
    "endpoint": {
        "traffic_bytes": (1.6e6, 0.5e6),
        "connection_frequency": (20.0, 5.0),
        "failed_connections": (0.8, 0.6),
        "auth_failures": (0.3, 0.4),
        "cpu_utilization": (32.0, 8.0),
        "memory_utilization": (38.0, 8.0),
        "packet_loss_pct": (0.3, 0.2),
        "bytes_out_ratio": (0.28, 0.07),
    },
}

PROTOCOLS = ("HTTPS", "TLS", "gRPC", "SSH", "DNS", "PostgreSQL")


@dataclass(frozen=True)
class SyntheticSample:
    features: dict[str, float]
    label: str  # "normal" or category name
    category: str  # "normal" or category name
    node_type: str
    protocol: str
    scenario_tag: str


def _sample_normal(profile: dict[str, tuple[float, float]], rng: np.random.Generator) -> dict[str, float]:
    values: dict[str, float] = {}
    # Shared load factor produces realistic correlation between traffic and connections/CPU.
    load = float(rng.normal(0.0, 1.0))
    for idx, name in enumerate(FEATURE_NAMES):
        mean, std = profile[name]
        shared = load if name in {"traffic_bytes", "connection_frequency", "cpu_utilization", "bytes_out_ratio"} else 0.0
        raw = mean + std * (0.65 * shared + 0.76 * float(rng.normal(0.0, 1.0)))
        lo, hi = FEATURE_BOUNDS[name]
        values[name] = float(np.clip(raw, lo, hi))
    return values


def sample_normal(node_type: str = "server", rng: Optional[np.random.Generator] = None) -> dict[str, float]:
    rng = rng or np.random.default_rng(42)
    return _sample_normal(NODE_TYPE_PROFILES.get(node_type, NODE_TYPE_PROFILES["server"]), rng)


def sample_anomaly(
    category: str,
    node_type: str = "server",
    rng: Optional[np.random.Generator] = None,
    intensity: float = 1.0,
) -> dict[str, float]:
    """Generate a behavioral deviation consistent with the requested category."""
    rng = rng or np.random.default_rng(42)
    profile = NODE_TYPE_PROFILES.get(node_type, NODE_TYPE_PROFILES["server"])
    features = _sample_normal(profile, rng)
    scale = max(0.5, min(1.5, intensity))

    if category == "unusual_traffic_volume":
        features["traffic_bytes"] = float(np.clip(features["traffic_bytes"] * (4.2 + 2.2 * scale), *FEATURE_BOUNDS["traffic_bytes"]))
        features["bytes_out_ratio"] = float(np.clip(0.88 + rng.normal(0, 0.04), *FEATURE_BOUNDS["bytes_out_ratio"]))
    elif category == "suspicious_auth_activity":
        features["auth_failures"] = float(np.clip(22 * scale + rng.normal(0, 5), *FEATURE_BOUNDS["auth_failures"]))
        features["failed_connections"] = float(np.clip(18 * scale + rng.normal(0, 4), *FEATURE_BOUNDS["failed_connections"]))
        features["connection_frequency"] = float(np.clip(features["connection_frequency"] * 2.4, *FEATURE_BOUNDS["connection_frequency"]))
    elif category == "unexpected_connection_frequency":
        features["connection_frequency"] = float(np.clip(165 * scale + rng.normal(0, 25), *FEATURE_BOUNDS["connection_frequency"]))
        features["failed_connections"] = float(np.clip(14 * scale + rng.normal(0, 3), *FEATURE_BOUNDS["failed_connections"]))
        features["traffic_bytes"] = float(np.clip(features["traffic_bytes"] * 2.0, *FEATURE_BOUNDS["traffic_bytes"]))
    elif category == "abnormal_resource_utilization":
        features["cpu_utilization"] = float(np.clip(90 + rng.normal(0, 4), *FEATURE_BOUNDS["cpu_utilization"]))
        features["memory_utilization"] = float(np.clip(92 + rng.normal(0, 3), *FEATURE_BOUNDS["memory_utilization"]))
        features["traffic_bytes"] = float(np.clip(features["traffic_bytes"] * 2.6, *FEATURE_BOUNDS["traffic_bytes"]))
    elif category == "abnormal_packet_loss":
        features["packet_loss_pct"] = float(np.clip(12 * scale + rng.normal(0, 2), *FEATURE_BOUNDS["packet_loss_pct"]))
        features["failed_connections"] = float(np.clip(16 * scale + rng.normal(0, 3), *FEATURE_BOUNDS["failed_connections"]))
    else:
        raise ValueError(f"Unknown synthetic anomaly category: {category}")

    return features


def generate_event_features(
    scenario: str = "normal",
    node_type: str = "server",
    rng: Optional[np.random.Generator] = None,
    seed: Optional[int] = None,
    intensity: float = 1.0,
) -> dict[str, float]:
    """Single telemetry feature vector used by both simulation and dataset builder."""
    rng = rng if rng is not None else np.random.default_rng(seed if seed is not None else 42)
    if scenario == "normal":
        return sample_normal(node_type, rng)
    if scenario in CATEGORIES:
        category = scenario
    elif scenario in SCENARIO_TO_CATEGORY:
        category = SCENARIO_TO_CATEGORY[scenario]
    else:
        raise ValueError(f"Unsupported synthetic scenario or category: {scenario}")
    return sample_anomaly(category, node_type, rng, intensity=intensity)


def build_dataset(
    normal_train: int = 2400,
    normal_eval: int = 600,
    anomalies_per_category: int = 120,
    seed: int = 42,
) -> tuple[list[SyntheticSample], list[SyntheticSample]]:
    """Balanced train (normal baseline only) and held-out labeled evaluation sets."""
    node_types = list(NODE_TYPE_PROFILES.keys())
    train_rng = np.random.default_rng(seed)
    eval_rng = np.random.default_rng(seed + 1)

    train: list[SyntheticSample] = []
    for i in range(normal_train):
        nt = node_types[int(train_rng.integers(0, len(node_types)))]
        train.append(
            SyntheticSample(
                features=sample_normal(nt, train_rng),
                label="normal",
                category="normal",
                node_type=nt,
                protocol=PROTOCOLS[i % len(PROTOCOLS)],
                scenario_tag="normal",
            )
        )

    test: list[SyntheticSample] = []
    for i in range(normal_eval):
        nt = node_types[int(eval_rng.integers(0, len(node_types)))]
        test.append(
            SyntheticSample(
                features=sample_normal(nt, eval_rng),
                label="normal",
                category="normal",
                node_type=nt,
                protocol=PROTOCOLS[i % len(PROTOCOLS)],
                scenario_tag="normal",
            )
        )

    for category in CATEGORIES:
        for i in range(anomalies_per_category):
            nt = node_types[int(eval_rng.integers(0, len(node_types)))]
            test.append(
                SyntheticSample(
                    features=sample_anomaly(
                        category,
                        nt,
                        eval_rng,
                        intensity=float(eval_rng.uniform(0.75, 1.25)),
                    ),
                    label=category,
                    category=category,
                    node_type=nt,
                    protocol=PROTOCOLS[i % len(PROTOCOLS)],
                    scenario_tag=category,
                )
            )
    return train, test
