"""Read-side serialization helpers for consistent API responses."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.sentinel import (
    NetworkConnection,
    NetworkNode,
    SecurityIncident,
    TelemetryEvent,
    ThreatDetection,
)
from app.schemas.sentinel import (
    NetworkConnectionOut,
    NetworkNodeOut,
    SecurityIncidentOut,
    TelemetryEventOut,
    ThreatDetectionOut,
)


def node_to_out(db: Session, node: NetworkNode) -> NetworkNodeOut:
    connections = (
        db.scalar(
            select(func.count(NetworkConnection.id)).where(
                (NetworkConnection.source_id == node.id) | (NetworkConnection.target_id == node.id)
            )
        )
        or 0
    )
    open_incidents = (
        db.scalar(
            select(func.count(SecurityIncident.id)).where(
                SecurityIncident.node_id == node.id,
                SecurityIncident.status.in_(("open", "investigating", "contained")),
            )
        )
        or 0
    )
    payload = NetworkNodeOut.model_validate(node)
    payload.connection_count = int(connections)
    payload.open_incident_count = int(open_incidents)
    return payload


def connection_to_out(db: Session, conn: NetworkConnection) -> NetworkConnectionOut:
    src = db.get(NetworkNode, conn.source_id)
    dst = db.get(NetworkNode, conn.target_id)
    return NetworkConnectionOut(
        id=conn.id,
        source_id=conn.source_id,
        target_id=conn.target_id,
        source_code=src.code if src else "UNKNOWN",
        target_code=dst.code if dst else "UNKNOWN",
        link_type=conn.link_type,
        bandwidth_mbps=conn.bandwidth_mbps,
        latency_ms=conn.latency_ms,
        active=conn.active,
    )


def telemetry_to_out(db: Session, event: TelemetryEvent) -> TelemetryEventOut:
    src = db.get(NetworkNode, event.source_node_id)
    dst = db.get(NetworkNode, event.destination_node_id) if event.destination_node_id else None
    return TelemetryEventOut(
        id=event.id,
        event_uid=event.event_uid,
        timestamp=event.timestamp,
        source_node_id=event.source_node_id,
        source_code=src.code if src else "UNKNOWN",
        destination_node_id=event.destination_node_id,
        destination_code=dst.code if dst else None,
        traffic_bytes=event.traffic_bytes,
        connection_frequency=event.connection_frequency,
        failed_connections=event.failed_connections,
        auth_failures=event.auth_failures,
        cpu_utilization=event.cpu_utilization,
        memory_utilization=event.memory_utilization,
        packet_loss_pct=event.packet_loss_pct,
        bytes_out_ratio=event.bytes_out_ratio,
        duration_ms=event.duration_ms,
        protocol=event.protocol,
        scenario_tag=event.scenario_tag,
        synthetic_label=event.synthetic_label,
    )


def detection_to_out(db: Session, detection: ThreatDetection) -> ThreatDetectionOut:
    node = db.get(NetworkNode, detection.node_id)
    incident = db.scalar(
        select(SecurityIncident).where(SecurityIncident.detection_id == detection.id)
    )
    if incident is None:
        # Correlated detections share the node's active/most-recent incident.
        incident = db.scalar(
            select(SecurityIncident)
            .where(
                SecurityIncident.node_id == detection.node_id,
                SecurityIncident.created_at <= detection.detected_at,
            )
            .order_by(SecurityIncident.created_at.desc())
        )
    payload = ThreatDetectionOut.model_validate(detection)
    payload.node_code = node.code if node else "UNKNOWN"
    payload.node_name = node.name if node else "Unknown"
    payload.incident_id = incident.id if incident else None
    return payload


def incident_to_out(db: Session, incident: SecurityIncident) -> SecurityIncidentOut:
    node = db.get(NetworkNode, incident.node_id)
    detection = db.get(ThreatDetection, incident.detection_id)
    payload = SecurityIncidentOut.model_validate(incident)
    payload.node_code = node.code if node else "UNKNOWN"
    payload.node_name = node.name if node else "Unknown"
    payload.node_status = node.status if node else "unknown"
    payload.threat_category = detection.threat_category if detection else None
    payload.anomaly_score = detection.anomaly_score if detection else None
    return payload


def build_topology(db: Session):
    """Bulk-computed topology avoiding per-node N+1 queries."""
    nodes = list(db.scalars(select(NetworkNode).order_by(NetworkNode.tier, NetworkNode.id)).all())
    connections = list(db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all())
    codes = {n.id: n.code for n in nodes}

    edge_counts: dict[int, int] = {}
    for conn in connections:
        edge_counts[conn.source_id] = edge_counts.get(conn.source_id, 0) + 1
        edge_counts[conn.target_id] = edge_counts.get(conn.target_id, 0) + 1

    inc_counts = dict(
        db.query(SecurityIncident.node_id, func.count(SecurityIncident.id))
        .where(SecurityIncident.status.in_(("open", "investigating", "contained")))
        .group_by(SecurityIncident.node_id)
        .all()
    )

    node_out = []
    for node in nodes:
        payload = NetworkNodeOut.model_validate(node)
        payload.connection_count = int(edge_counts.get(node.id, 0))
        payload.open_incident_count = int(inc_counts.get(node.id, 0))
        node_out.append(payload)
    conn_out = [
        NetworkConnectionOut(
            id=c.id,
            source_id=c.source_id,
            target_id=c.target_id,
            source_code=codes.get(c.source_id, "UNKNOWN"),
            target_code=codes.get(c.target_id, "UNKNOWN"),
            link_type=c.link_type,
            bandwidth_mbps=c.bandwidth_mbps,
            latency_ms=c.latency_ms,
            active=c.active,
        )
        for c in connections
    ]
    return {"nodes": node_out, "connections": conn_out}


def paginate(total: int, page: int, page_size: int) -> dict[str, int]:
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": max(1, (total + page_size - 1) // page_size),
    }
