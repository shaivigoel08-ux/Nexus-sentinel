"""Reproducible synthetic demonstration environment seeder."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.ml.classify import classify_detection
from app.ml.dataset import generate_event_features
from app.ml.detector import get_detector
from app.ml.features import build_feature_dict
from app.models.sentinel import (
    AIRecommendation,
    AuditLog,
    Department,
    NetworkConnection,
    NetworkNode,
    NetworkSubnet,
    NetworkZone,
    ResponseAction,
    RiskAssessment,
    SecurityIncident,
    SegmentationPolicy,
    SimulationSession,
    TelemetryEvent,
    ThreatDetection,
    TopologySnapshot,
    User,
    utcnow,
)
from app.services.risk import compute_risk_assessment
from app.services.intelligence import build_recommendations
from app.twin.generator import backfill_enterprise_twin, seed_enterprise_twin
from app.twin.policy import ensure_default_policies

NODE_COMPOSITION = (
    ("gateway", 6, 0),
    ("cloud", 14, 1),
    ("server", 28, 2),
    ("database", 24, 3),
    ("endpoint", 56, 4),
)
ZONES = {
    "gateway": "perimeter",
    "cloud": "cloud-fabric",
    "server": "core-services",
    "database": "data-vault",
    "endpoint": "workforce",
}
CRITICALITY = {"gateway": 5, "cloud": 4, "server": 4, "database": 5, "endpoint": 2}
EXPOSURE = {"gateway": 0.85, "cloud": 0.65, "server": 0.50, "database": 0.35, "endpoint": 0.40}
PROTOCOLS = ("HTTPS", "TLS", "gRPC", "SSH", "DNS", "PostgreSQL")
HISTORICAL_SCENARIOS = (
    ("credential_storm", "NS-SRV-003", "contained"),
    ("exfiltration_surge", "NS-CLD-002", "recovered"),
    ("resource_hijack", "NS-EPT-014", "open"),
)


def uid(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}"


def clear_demo_data(db: Session) -> None:
    db.execute(update(NetworkSubnet).values(gateway_node_id=None))
    db.execute(update(NetworkConnection).values(policy_rule_id=None))
    for model in (
        ResponseAction,
        AIRecommendation,
        RiskAssessment,
        SecurityIncident,
        ThreatDetection,
        TelemetryEvent,
        NetworkConnection,
        SegmentationPolicy,
        NetworkNode,
        NetworkSubnet,
        NetworkZone,
        Department,
        TopologySnapshot,
        SimulationSession,
        AuditLog,
    ):
        db.execute(delete(model))
    db.commit()


def create_default_user(db: Session) -> None:
    existing = db.scalar(select(User).where(User.username == "soc-analyst"))
    if existing:
        return
    db.add(
        User(
            username="soc-analyst",
            display_name="SOC Analyst",
            email="analyst@nexus-sentinel.local",
            role="analyst",
            is_active=True,
        )
    )
    db.commit()


def seed_nodes_and_connections(db: Session, seed: int = 42) -> list[NetworkNode]:
    return seed_enterprise_twin(db, seed=seed)


def ingest_synthetic_telemetry_record(
    db: Session,
    source: NetworkNode,
    destination: NetworkNode | None,
    scenario: str,
    rng: np.random.Generator,
    timestamp: datetime | None = None,
    intensity: float = 1.0,
) -> dict[str, Any]:
    """Create a telemetry event, run the ML detector, classify and persist."""
    from app.services.detection import persist_detection_and_incident

    features = generate_event_features(
        scenario=scenario,
        node_type=source.node_type,
        rng=rng,
        intensity=intensity,
    )
    event = TelemetryEvent(
        event_uid=uid("EVT"),
        timestamp=timestamp or utcnow(),
        source_node_id=source.id,
        destination_node_id=destination.id if destination else None,
        protocol=PROTOCOLS[int(rng.integers(0, len(PROTOCOLS)))],
        scenario_tag=scenario,
        synthetic_label="normal" if scenario == "normal" else "anomalous",
        duration_ms=round(float(rng.uniform(40, 350)), 2),
        **features,
    )
    db.add(event)
    db.flush()

    detector = get_detector()
    result = detector.evaluate(build_feature_dict(event))
    classification = classify_detection(result, node_criticality=source.criticality, scenario_tag=scenario)
    return persist_detection_and_incident(
        db,
        event=event,
        source=source,
        detector_result=result,
        classification=classification,
        session=None,
        commit=False,
        pending_events=[],
    )


def seed_historical_activity(db: Session, nodes: list[NetworkNode], seed: int = 42) -> None:
    rng = np.random.default_rng(seed + 100)
    now = utcnow()
    by_code = {node.code: node for node in nodes}

    # 240 normal telemetry events distributed over the last 6 hours (hourly buckets for trends).
    for i in range(240):
        source = nodes[int(rng.integers(0, len(nodes)))]
        destination = nodes[int(rng.integers(0, len(nodes)))]
        event_time = now - timedelta(minutes=int(rng.uniform(0, 360)))
        features = generate_event_features("normal", source.node_type, rng)
        db.add(
            TelemetryEvent(
                event_uid=uid("EVT"),
                timestamp=event_time,
                source_node_id=source.id,
                destination_node_id=destination.id,
                protocol=PROTOCOLS[int(rng.integers(0, len(PROTOCOLS)))],
                scenario_tag="normal",
                synthetic_label="normal",
                duration_ms=round(float(rng.uniform(40, 350)), 2),
                **features,
            )
        )
    db.flush()

    # A few deterministic historical anomalies with genuine ML detections and incidents.
    for idx, (scenario, code, final_status) in enumerate(HISTORICAL_SCENARIOS):
        target = by_code.get(code, nodes[10 + idx])
        timestamp = now - timedelta(minutes=150 - idx * 40)
        outcome = ingest_synthetic_telemetry_record(db, target, nodes[0], scenario, rng, timestamp=timestamp)
        detection = outcome.get("detection")
        incident = outcome.get("incident")
        if detection and incident and detection.is_anomaly:
            risk = db.scalar(select(RiskAssessment).where(RiskAssessment.incident_id == incident.id))
            if risk:
                target.risk_score = risk.risk_score
            if final_status in ("contained", "recovered"):
                from app.schemas.sentinel import ApprovalRequest, RecoveryRequest
                from app.services.response import approve_containment, recover_node

                approve_containment(
                    db,
                    ApprovalRequest(
                        incident_id=incident.id,
                        approval_token=settings.analyst_api_key,
                        actor="soc-analyst",
                        note="Historical synthetic containment approved for demonstration.",
                    ),
                )
                if final_status == "recovered":
                    recover_node(
                        db,
                        RecoveryRequest(
                            incident_id=incident.id,
                            approval_token=settings.analyst_api_key,
                            actor="soc-analyst",
                            note="Historical synthetic recovery completed for demonstration.",
                        ),
                    )
            incident.timeline.append(
                {
                    "timestamp": utcnow().isoformat(),
                    "event": "seed_historical_state",
                    "actor": "system",
                    "detail": f"Historical synthetic demonstration incident seeded as {final_status}.",
                }
            )
    db.commit()


def ensure_seeded(db: Session, seed: int = 42) -> dict[str, Any]:
    node_count = db.query(NetworkNode).count()
    if node_count == 0:
        create_default_user(db)
        session = SimulationSession(
            session_uid=uid("SIM"),
            name="SOC Demonstration Session",
            status="idle",
            scenario="credential_storm",
            seed=seed,
        )
        db.add(session)
        db.flush()
        nodes = seed_nodes_and_connections(db, seed=seed)
        ensure_default_policies(db, commit=True)
        seed_historical_activity(db, nodes, seed=seed)
        return {"seeded": True, "nodes": len(nodes), "connections": db.query(NetworkConnection).count()}
    if (db.scalar(select(func.count(TopologySnapshot.id))) or 0) == 0:
        backfill_enterprise_twin(db, seed=seed)
    if (db.scalar(select(func.count(SegmentationPolicy.id))) or 0) == 0:
        ensure_default_policies(db, commit=True)
    return {"seeded": False, "nodes": node_count, "connections": db.query(NetworkConnection).count()}


def reset_and_reseed(db: Session, seed: int = 42) -> dict[str, Any]:
    clear_demo_data(db)
    get_detector()  # ensure persisted model available
    return ensure_seeded(db, seed=seed)
