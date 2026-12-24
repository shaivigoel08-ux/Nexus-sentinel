"""Synthetic telemetry generation and ML evaluation integration."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.ml.classify import classify_detection
from app.ml.dataset import generate_event_features
from app.ml.detector import get_detector
from app.ml.features import build_feature_dict
from app.models.sentinel import NetworkNode, SecurityIncident, TelemetryEvent, ThreatDetection, utcnow
from app.services.detection import emit, persist_detection_and_incident
from app.services.seed import PROTOCOLS, uid

SCENARIOS = {
    "normal",
    "credential_storm",
    "exfiltration_surge",
    "resource_hijack",
    "network_flood",
    "packet_loss_anomaly",
}


def generate_telemetry_batch(
    db: Session,
    count: int = 10,
    scenario: str = "normal",
    target_node_code: str | None = None,
    seed: int | None = None,
    simulation_session=None,
) -> dict[str, Any]:
    if scenario not in SCENARIOS:
        raise ValueError(f"Unsupported scenario: {scenario}")
    rng = np.random.default_rng(seed if seed is not None else 42)
    nodes = db.scalars(select(NetworkNode).order_by(NetworkNode.id)).all()
    if not nodes:
        raise ValueError("Network has not been seeded")

    target = next((n for n in nodes if n.code == target_node_code), None) if target_node_code else None
    if target_node_code and target is None:
        raise ValueError(f"Unknown node code: {target_node_code}")

    detector = get_detector()
    detections_created = 0
    incidents_created_before = db.scalar(select(func.count(SecurityIncident.id))) or 0
    emitted: list[dict[str, Any]] = []

    for i in range(count):
        source = target if (target and scenario != "normal") else nodes[int(rng.integers(0, len(nodes)))]
        destination = nodes[int(rng.integers(0, len(nodes)))]
        features = generate_event_features(scenario, source.node_type, rng)
        event = TelemetryEvent(
            event_uid=uid("EVT"),
            timestamp=utcnow() + timedelta(milliseconds=i),
            source_node_id=source.id,
            destination_node_id=destination.id,
            protocol=PROTOCOLS[int(rng.integers(0, len(PROTOCOLS)))],
            scenario_tag=scenario,
            synthetic_label="normal" if scenario == "normal" else "anomalous",
            duration_ms=round(float(rng.uniform(40, 350)), 2),
            **features,
        )
        db.add(event)
        db.flush()

        result = detector.evaluate(build_feature_dict(event))
        classification = classify_detection(result, source.criticality, scenario)
        outcome = persist_detection_and_incident(
            db,
            event=event,
            source=source,
            detector_result=result,
            classification=classification,
            session=simulation_session,
        )
        if outcome["detection"]:
            detections_created += 1
        emitted.append(
            {
                "event_uid": event.event_uid,
                "node_code": source.code,
                "scenario": scenario,
                "anomaly_score": result.anomaly_score,
                "is_anomaly": result.is_anomaly,
                "severity": classification.severity,
                "detection_uid": outcome["detection"].detection_uid if outcome["detection"] else None,
            }
        )

    db.commit()
    incidents_created = max(0, (db.scalar(select(func.count(SecurityIncident.id))) or 0) - incidents_created_before)
    return {
        "generated": count,
        "scenario": scenario,
        "target_node_code": target.code if target else None,
        "detections_created": detections_created,
        "incidents_created": incidents_created,
        "model_version": detector.metadata()["model_version"],
        "events": emitted,
    }


def telemetry_stats(db: Session) -> dict[str, Any]:
    total = db.scalar(select(func.count(TelemetryEvent.id))) or 0
    anomalous = db.scalar(select(func.count(TelemetryEvent.id)).where(TelemetryEvent.synthetic_label == "anomalous")) or 0
    detections = db.scalar(select(func.count(ThreatDetection.id))) or 0
    return {
        "total_events": total,
        "normal_events": total - anomalous,
        "anomalous_scenario_events": anomalous,
        "ml_detections": detections,
        "synthetic_only": True,
    }
