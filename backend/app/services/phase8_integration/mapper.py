"""Explicit typed mapper from persisted Phase 3 TelemetryEvent to Phase 5 observable contract."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Mapping, Optional

from sqlalchemy.orm import Session

from app.ml.features import FEATURE_NAMES
from app.models.sentinel import NetworkNode, TelemetryEvent
from app.telemetry_engine.validation import assert_no_ground_truth_leakage

FORBIDDEN_INFERENCE_FIELDS = frozenset(
    {
        "synthetic_label",
        "ground_truth_category",
        "scenario_tag",
        "campaign_uid",
        "campaign_stage",
        "is_policy_violation",
        "dataset_uid",
    }
)


class TelemetryMappingError(ValueError):
    """Raised when a persisted TelemetryEvent cannot be safely mapped to Phase 5."""


@dataclass(frozen=True)
class MappedObservableEvent:
    """Strictly separated inference features, observable context, and provenance."""

    telemetry_event_id: int
    event_uid: str
    campaign_uid: Optional[str]
    inference_features: dict[str, float]
    node_id: int
    node_code: str
    node_type: str
    timestamp_utc: datetime
    source_ip: Optional[str]
    destination_ip: Optional[str]
    domain: Optional[str]
    url: Optional[str]
    file_hash: Optional[str]
    provenance: dict[str, Any]


class TelemetryMappingService:
    """Maps Phase 3 TelemetryEvent ORM rows into Phase 5 observable inputs without label leakage."""

    @staticmethod
    def build_inference_features(event: TelemetryEvent) -> dict[str, float]:
        features: dict[str, float] = {}
        for name in FEATURE_NAMES:
            raw = getattr(event, name, None)
            if raw is None:
                raise TelemetryMappingError(f"Missing required observable feature '{name}' on event '{event.event_uid}'.")
            try:
                val = float(raw)
            except (TypeError, ValueError) as exc:
                raise TelemetryMappingError(
                    f"Non-numeric observable feature '{name}' on event '{event.event_uid}'."
                ) from exc
            if not math.isfinite(val):
                raise TelemetryMappingError(
                    f"Non-finite observable feature '{name}' on event '{event.event_uid}'."
                )
            if val < 0.0:
                raise TelemetryMappingError(
                    f"Negative observable feature '{name}'={val} on event '{event.event_uid}'."
                )
            features[name] = val

        # Enforce both Phase 3 leakage guard and explicit forbidden-key guard.
        assert_no_ground_truth_leakage(features)
        leaked = FORBIDDEN_INFERENCE_FIELDS.intersection(features.keys())
        if leaked:
            raise TelemetryMappingError(f"Ground-truth leakage detected in inference features: {sorted(leaked)}")
        return features

    def map_event(
        self,
        db: Session,
        event: TelemetryEvent,
        *,
        overrides: Optional[Mapping[str, Optional[str]]] = None,
    ) -> MappedObservableEvent:
        if not event.event_uid:
            raise TelemetryMappingError("TelemetryEvent is missing event_uid.")
        if event.timestamp is None:
            raise TelemetryMappingError(f"TelemetryEvent '{event.event_uid}' is missing timestamp.")

        source_node = db.get(NetworkNode, event.source_node_id)
        if source_node is None:
            raise TelemetryMappingError(
                f"Source NetworkNode id={event.source_node_id} not found for event '{event.event_uid}'."
            )

        dest_node = db.get(NetworkNode, event.destination_node_id) if event.destination_node_id else None
        features = self.build_inference_features(event)

        ov = overrides or {}
        src_ip = ov.get("source_ip") or source_node.synthetic_ip
        dst_ip = ov.get("destination_ip") or (dest_node.synthetic_ip if dest_node else None)

        provenance = {
            "event_uid": event.event_uid,
            "telemetry_event_id": event.id,
            "campaign_uid": event.campaign_uid,
            "dataset_uid": event.dataset_uid,
            "source_node_code": source_node.code,
            "destination_node_code": dest_node.code if dest_node else None,
            "protocol": event.protocol,
            "destination_port": event.destination_port,
        }

        return MappedObservableEvent(
            telemetry_event_id=event.id,
            event_uid=event.event_uid,
            campaign_uid=event.campaign_uid,
            inference_features=features,
            node_id=source_node.id,
            node_code=source_node.code,
            node_type=source_node.node_type,
            timestamp_utc=event.timestamp,
            source_ip=src_ip,
            destination_ip=dst_ip,
            domain=ov.get("domain"),
            url=ov.get("url"),
            file_hash=ov.get("file_hash"),
            provenance=provenance,
        )
