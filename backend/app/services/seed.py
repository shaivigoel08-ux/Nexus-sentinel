"""Reproducible synthetic demonstration environment seeder."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.ml.classify import classify_detection
from app.ml.dataset import generate_event_features
from app.ml.detector import get_detector
from app.ml.features import build_feature_dict
from app.models.sentinel import (
    AIRecommendation,
    AuditLog,
    NetworkConnection,
    NetworkNode,
    ResponseAction,
    RiskAssessment,
    SecurityIncident,
    SimulationSession,
    TelemetryEvent,
    ThreatDetection,
    User,
    utcnow,
)
from app.services.risk import compute_risk_assessment
from app.services.intelligence import build_recommendations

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
    for model in (
        ResponseAction,
        AIRecommendation,
        RiskAssessment,
        SecurityIncident,
        ThreatDetection,
        TelemetryEvent,
        NetworkConnection,
        NetworkNode,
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
    rng = np.random.default_rng(seed)
    nodes: list[NetworkNode] = []
    by_type: dict[str, list[NetworkNode]] = {}
    code_counters: dict[str, int] = {}

    prefixes = {"gateway": "GW", "cloud": "CLD", "server": "SRV", "database": "DB", "endpoint": "EPT"}
    ip_octets = iter(
        (a, b, c, d)
        for a in (10, 192, 198, 203)
        for b in range(0, 12)
        for c in range(0, 12)
        for d in range(1, 255)
    )

    for node_type, count, tier in NODE_COMPOSITION:
        by_type[node_type] = []
        for i in range(1, count + 1):
            code_counters[node_type] = i
            a, b, c, d = next(ip_octets)
            ip = f"{a}.{b}.{c}.{d}"
            node = NetworkNode(
                code=f"NS-{prefixes[node_type]}-{i:03d}",
                name=f"{node_type.title()} Node {i:03d}",
                node_type=node_type,
                status="healthy",
                zone=ZONES[node_type],
                criticality=CRITICALITY[node_type],
                exposure=EXPOSURE[node_type],
                synthetic_ip=ip,
                risk_score=round(float(rng.uniform(3.0, 12.0)), 2),
                tier=tier,
            )
            nodes.append(node)
            by_type[node_type].append(node)
    db.add_all(nodes)
    db.flush()

    pair_keys: set[tuple[int, int]] = set()
    connections: list[NetworkConnection] = []

    def link(src: NetworkNode, dst: NetworkNode) -> None:
        if src.id == dst.id:
            return
        key = (min(src.id, dst.id), max(src.id, dst.id))
        if key in pair_keys:
            return
        pair_keys.add(key)
        connections.append(
            NetworkConnection(
                source_id=src.id,
                target_id=dst.id,
                link_type="backbone" if src.tier <= 1 else "service",
                bandwidth_mbps=int(rng.choice([1000, 2000, 10000])),
                latency_ms=round(float(rng.uniform(0.8, 8.0)), 2),
                active=True,
            )
        )

    # Hierarchical connectivity: each node has 1-3 deterministic upstream links.
    for tier_idx in range(1, len(NODE_COMPOSITION)):
        _, _, parent_tier = NODE_COMPOSITION[tier_idx - 1]
        parents = [n for n in nodes if n.tier == parent_tier]
        children = [n for n in nodes if n.tier == tier_idx]
        for child in children:
            degree = int(rng.integers(1, 4))
            for parent in rng.choice(parents, size=min(degree, len(parents)), replace=False):
                link(parent, child)
            # A few lateral links for mesh realism.
            if len(children) > 2 and rng.random() < 0.30:
                peer = children[int(rng.integers(0, len(children)))]
                link(child, peer)
    for idx in range(len(nodes) - 1):
        if nodes[idx].tier == 0 or (nodes[idx].tier == 1 and rng.random() < 0.25):
            link(nodes[idx], nodes[idx + 1])

    db.add_all(connections)
    db.commit()
    return nodes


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
        seed_historical_activity(db, nodes, seed=seed)
        return {"seeded": True, "nodes": len(nodes), "connections": db.query(NetworkConnection).count()}
    return {"seeded": False, "nodes": node_count, "connections": db.query(NetworkConnection).count()}


def reset_and_reseed(db: Session, seed: int = 42) -> dict[str, Any]:
    clear_demo_data(db)
    get_detector()  # ensure persisted model available
    return ensure_seeded(db, seed=seed)
