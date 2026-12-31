"""Ground-truth separation, normalization, and ML leakage prevention (Stage 3.5)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Mapping, Optional, Sequence

import numpy as np

from app.ml.features import FEATURE_NAMES, features_to_matrix, validate_features
from app.telemetry_engine.anomalies import GeneratedAnomalyEvent
from app.telemetry_engine.campaigns import GeneratedCampaignEvent
from app.telemetry_engine.normal import GeneratedNormalEvent
from app.telemetry_engine.temporal import ensure_utc
from app.telemetry_engine.validation import (
    GROUND_TRUTH_TELEMETRY_FIELDS,
    OBSERVABLE_TELEMETRY_FIELDS,
    TelemetryValidationError,
    assert_no_ground_truth_leakage,
    validate_campaign_metadata,
    validate_protocol_port,
)


class GroundTruthSeparationError(TelemetryValidationError):
    """Raised when observable/ground-truth separation or ML feature isolation fails."""


@dataclass(frozen=True)
class ObservableTelemetry:
    """Observable telemetry fields only (no synthetic labels or campaign provenance)."""

    event_uid: str
    timestamp: datetime
    source_node_id: int
    source_code: str
    destination_node_id: Optional[int]
    destination_code: Optional[str]
    protocol: str
    destination_port: Optional[int]
    duration_ms: float
    features: dict[str, float]


@dataclass(frozen=True)
class GroundTruthMetadata:
    """Internal ground-truth metadata (never exposed to ML feature vectors)."""

    synthetic_label: str
    ground_truth_category: str
    scenario_tag: str
    anomaly_category: Optional[str]
    ground_truth_severity: Optional[str]
    campaign_uid: Optional[str]
    campaign_stage: Optional[str]
    is_policy_violation: bool
    attempted_only: bool
    dataset_uid: Optional[str]


@dataclass(frozen=True)
class DatasetRecord:
    """Unified dataset record preserving strict observable vs. ground-truth separation."""

    observable: ObservableTelemetry
    ground_truth: GroundTruthMetadata


def from_normal_event(
    event: GeneratedNormalEvent,
    *,
    event_uid: str,
    dataset_uid: Optional[str] = None,
) -> DatasetRecord:
    validate_protocol_port(event.protocol, event.destination_port, allow_none_port=False, strict_affinity=True)
    cleaned = validate_features(event.features, fill_missing=False)
    assert_no_ground_truth_leakage(cleaned)
    return DatasetRecord(
        observable=ObservableTelemetry(
            event_uid=event_uid,
            timestamp=ensure_utc(event.timestamp),
            source_node_id=event.source_node_id,
            source_code=event.source_code,
            destination_node_id=event.destination_node_id,
            destination_code=event.destination_code,
            protocol=event.protocol,
            destination_port=event.destination_port,
            duration_ms=event.duration_ms,
            features=cleaned,
        ),
        ground_truth=GroundTruthMetadata(
            synthetic_label="normal",
            ground_truth_category="normal",
            scenario_tag=event.scenario_tag,
            anomaly_category=None,
            ground_truth_severity=None,
            campaign_uid=None,
            campaign_stage=None,
            is_policy_violation=False,
            attempted_only=False,
            dataset_uid=dataset_uid,
        ),
    )


def from_anomaly_event(
    event: GeneratedAnomalyEvent,
    *,
    event_uid: str,
    dataset_uid: Optional[str] = None,
) -> DatasetRecord:
    validate_protocol_port(event.protocol, event.destination_port, allow_none_port=False, strict_affinity=True)
    cleaned = validate_features(event.features, fill_missing=False)
    assert_no_ground_truth_leakage(cleaned)
    return DatasetRecord(
        observable=ObservableTelemetry(
            event_uid=event_uid,
            timestamp=ensure_utc(event.timestamp),
            source_node_id=event.source_node_id,
            source_code=event.source_code,
            destination_node_id=event.destination_node_id,
            destination_code=event.destination_code,
            protocol=event.protocol,
            destination_port=event.destination_port,
            duration_ms=event.duration_ms,
            features=cleaned,
        ),
        ground_truth=GroundTruthMetadata(
            synthetic_label=event.synthetic_label,
            ground_truth_category=event.ground_truth_category,
            scenario_tag=event.scenario_tag,
            anomaly_category=event.anomaly_category,
            ground_truth_severity=event.ground_truth_severity,
            campaign_uid=event.campaign_uid,
            campaign_stage=event.campaign_stage,
            is_policy_violation=event.is_policy_violation,
            attempted_only=event.attempted_only,
            dataset_uid=dataset_uid or event.dataset_uid,
        ),
    )


def from_campaign_event(
    event: GeneratedCampaignEvent,
    *,
    event_uid: str,
    dataset_uid: Optional[str] = None,
) -> DatasetRecord:
    validate_protocol_port(event.protocol, event.destination_port, allow_none_port=False, strict_affinity=True)
    validate_campaign_metadata(event.campaign_uid, event.campaign_stage)
    cleaned = validate_features(event.features, fill_missing=False)
    assert_no_ground_truth_leakage(cleaned)
    return DatasetRecord(
        observable=ObservableTelemetry(
            event_uid=event_uid,
            timestamp=ensure_utc(event.timestamp),
            source_node_id=event.source_node_id,
            source_code=event.source_code,
            destination_node_id=event.destination_node_id,
            destination_code=event.destination_code,
            protocol=event.protocol,
            destination_port=event.destination_port,
            duration_ms=event.duration_ms,
            features=cleaned,
        ),
        ground_truth=GroundTruthMetadata(
            synthetic_label=event.synthetic_label,
            ground_truth_category=event.ground_truth_category,
            scenario_tag=event.scenario_tag,
            anomaly_category=event.anomaly_category,
            ground_truth_severity=event.ground_truth_severity,
            campaign_uid=event.campaign_uid,
            campaign_stage=event.campaign_stage,
            is_policy_violation=event.is_policy_violation,
            attempted_only=event.attempted_only,
            dataset_uid=dataset_uid or event.dataset_uid,
        ),
    )


def extract_observable_dict(record: DatasetRecord) -> dict[str, Any]:
    obs = record.observable
    payload: dict[str, Any] = {
        "event_uid": obs.event_uid,
        "timestamp": obs.timestamp.isoformat(),
        "source_node_id": obs.source_node_id,
        "source_code": obs.source_code,
        "destination_node_id": obs.destination_node_id,
        "destination_code": obs.destination_code,
        "protocol": obs.protocol,
        "destination_port": obs.destination_port,
        "duration_ms": obs.duration_ms,
    }
    for fname in FEATURE_NAMES:
        payload[fname] = obs.features[fname]
    return payload


def extract_ground_truth_dict(record: DatasetRecord) -> dict[str, Any]:
    gt = record.ground_truth
    return {
        "synthetic_label": gt.synthetic_label,
        "ground_truth_category": gt.ground_truth_category,
        "scenario_tag": gt.scenario_tag,
        "anomaly_category": gt.anomaly_category,
        "ground_truth_severity": gt.ground_truth_severity,
        "campaign_uid": gt.campaign_uid,
        "campaign_stage": gt.campaign_stage,
        "is_policy_violation": gt.is_policy_violation,
        "attempted_only": gt.attempted_only,
        "dataset_uid": gt.dataset_uid,
    }


def extract_ml_feature_dict(record: DatasetRecord) -> dict[str, float]:
    """Return strictly FEATURE_NAMES for ML training/evaluation with zero ground-truth leakage."""
    features = {name: float(record.observable.features[name]) for name in FEATURE_NAMES}
    assert_no_ground_truth_leakage(features)
    return features


def extract_ml_feature_matrix(records: Sequence[DatasetRecord]) -> np.ndarray:
    """Build an (N, len(FEATURE_NAMES)) numpy matrix strictly from observable ML features."""
    rows: list[Mapping[str, Any]] = [extract_ml_feature_dict(r) for r in records]
    return features_to_matrix(rows, fill_missing=False)


def verify_no_ml_leakage(records: Sequence[DatasetRecord]) -> None:
    """Assert that every record's observable & ML feature representation is leakage-free."""
    if not set(FEATURE_NAMES).isdisjoint(GROUND_TRUTH_TELEMETRY_FIELDS):
        raise GroundTruthSeparationError("FEATURE_NAMES overlaps with GROUND_TRUTH_TELEMETRY_FIELDS")
    if not set(FEATURE_NAMES).issubset(OBSERVABLE_TELEMETRY_FIELDS):
        raise GroundTruthSeparationError("FEATURE_NAMES must be a subset of OBSERVABLE_TELEMETRY_FIELDS")
    for rec in records:
        if not rec.observable.event_uid:
            raise GroundTruthSeparationError("Record missing event_uid")
        if rec.observable.source_node_id is None:
            raise GroundTruthSeparationError("Record missing source_node_id")
        validate_campaign_metadata(rec.ground_truth.campaign_uid, rec.ground_truth.campaign_stage)
        extract_ml_feature_dict(rec)
