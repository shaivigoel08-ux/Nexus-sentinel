"""Read-side serialization helpers for consistent API responses."""

from __future__ import annotations

from sqlalchemy import func, select, union_all
from sqlalchemy.orm import Session

from app.models.sentinel import (
    Department,
    NetworkConnection,
    NetworkNode,
    NetworkSubnet,
    NetworkZone,
    SecurityIncident,
    SegmentationPolicy,
    TelemetryEvent,
    ThreatDetection,
    TopologySnapshot,
)
from app.schemas.sentinel import (
    DepartmentOut,
    NetworkConnectionOut,
    NetworkNodeOut,
    NetworkSubnetOut,
    NetworkZoneOut,
    SecurityIncidentOut,
    SegmentationPolicyOut,
    TelemetryEventOut,
    ThreatDetectionOut,
    TopologyMetadataOut,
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
    if node.department_id:
        dept = db.get(Department, node.department_id)
        if dept:
            payload.department_code = dept.code
            payload.department_name = dept.name
    if node.subnet_id:
        sub = db.get(NetworkSubnet, node.subnet_id)
        if sub:
            payload.subnet_cidr = sub.cidr
            payload.vlan_id = sub.vlan_id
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
        allowed_protocols=list(conn.allowed_protocols or []),
        allowed_ports=list(conn.allowed_ports or []),
        direction=conn.direction,
        purpose=conn.purpose,
        trust_level=conn.trust_level,
        policy_status=conn.policy_status,
        policy_rule_id=conn.policy_rule_id,
        violation_reason=conn.violation_reason,
        is_legacy=conn.is_legacy,
        enforcement_state=conn.enforcement_state,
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

    dept_ids = {n.department_id for n in nodes if n.department_id}
    subnet_ids = {n.subnet_id for n in nodes if n.subnet_id}
    dept_meta = (
        {
            did: (code, name)
            for did, code, name in db.query(Department.id, Department.code, Department.name)
            .where(Department.id.in_(dept_ids))
            .all()
        }
        if dept_ids
        else {}
    )
    subnet_meta = (
        {
            sid: (cidr, vlan_id)
            for sid, cidr, vlan_id in db.query(NetworkSubnet.id, NetworkSubnet.cidr, NetworkSubnet.vlan_id)
            .where(NetworkSubnet.id.in_(subnet_ids))
            .all()
        }
        if subnet_ids
        else {}
    )

    node_out = []
    for node in nodes:
        payload = NetworkNodeOut.model_validate(node)
        payload.connection_count = int(edge_counts.get(node.id, 0))
        payload.open_incident_count = int(inc_counts.get(node.id, 0))
        if node.department_id and node.department_id in dept_meta:
            payload.department_code, payload.department_name = dept_meta[node.department_id]
        if node.subnet_id and node.subnet_id in subnet_meta:
            payload.subnet_cidr, payload.vlan_id = subnet_meta[node.subnet_id]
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
            allowed_protocols=list(c.allowed_protocols or []),
            allowed_ports=list(c.allowed_ports or []),
            direction=c.direction,
            purpose=c.purpose,
            trust_level=c.trust_level,
            policy_status=c.policy_status,
            policy_rule_id=c.policy_rule_id,
            violation_reason=c.violation_reason,
            is_legacy=c.is_legacy,
            enforcement_state=c.enforcement_state,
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


def nodes_to_out(db: Session, nodes: list[NetworkNode]) -> list[NetworkNodeOut]:
    """Bulk-serialize NetworkNode rows without per-row N+1 queries."""
    if not nodes:
        return []
    node_ids = [n.id for n in nodes]
    edge_union = union_all(
        select(NetworkConnection.source_id.label("nid")).where(NetworkConnection.source_id.in_(node_ids)),
        select(NetworkConnection.target_id.label("nid")).where(NetworkConnection.target_id.in_(node_ids)),
    ).subquery()
    edge_counts = {
        nid: int(cnt)
        for nid, cnt in db.query(edge_union.c.nid, func.count()).group_by(edge_union.c.nid).all()
    }

    inc_counts = {
        nid: int(cnt)
        for nid, cnt in db.query(SecurityIncident.node_id, func.count(SecurityIncident.id))
        .where(
            SecurityIncident.node_id.in_(node_ids),
            SecurityIncident.status.in_(("open", "investigating", "contained")),
        )
        .group_by(SecurityIncident.node_id)
        .all()
    }

    dept_ids = {n.department_id for n in nodes if n.department_id}
    subnet_ids = {n.subnet_id for n in nodes if n.subnet_id}
    dept_meta = (
        {
            did: (code, name)
            for did, code, name in db.query(Department.id, Department.code, Department.name)
            .where(Department.id.in_(dept_ids))
            .all()
        }
        if dept_ids
        else {}
    )
    subnet_meta = (
        {
            sid: (cidr, vlan_id)
            for sid, cidr, vlan_id in db.query(NetworkSubnet.id, NetworkSubnet.cidr, NetworkSubnet.vlan_id)
            .where(NetworkSubnet.id.in_(subnet_ids))
            .all()
        }
        if subnet_ids
        else {}
    )

    out: list[NetworkNodeOut] = []
    for node in nodes:
        payload = NetworkNodeOut.model_validate(node)
        payload.connection_count = edge_counts.get(node.id, 0)
        payload.open_incident_count = inc_counts.get(node.id, 0)
        if node.department_id and node.department_id in dept_meta:
            payload.department_code, payload.department_name = dept_meta[node.department_id]
        if node.subnet_id and node.subnet_id in subnet_meta:
            payload.subnet_cidr, payload.vlan_id = subnet_meta[node.subnet_id]
        out.append(payload)
    return out


def connections_to_out(db: Session, connections: list[NetworkConnection]) -> list[NetworkConnectionOut]:
    """Bulk-serialize NetworkConnection rows with a single node-code lookup."""
    if not connections:
        return []
    node_ids = {c.source_id for c in connections} | {c.target_id for c in connections}
    codes = dict(db.query(NetworkNode.id, NetworkNode.code).where(NetworkNode.id.in_(node_ids)).all())
    return [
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
            allowed_protocols=list(c.allowed_protocols or []),
            allowed_ports=list(c.allowed_ports or []),
            direction=c.direction,
            purpose=c.purpose,
            trust_level=c.trust_level,
            policy_status=c.policy_status,
            policy_rule_id=c.policy_rule_id,
            violation_reason=c.violation_reason,
            is_legacy=c.is_legacy,
            enforcement_state=c.enforcement_state,
        )
        for c in connections
    ]


def telemetry_list_to_out(db: Session, events: list[TelemetryEvent]) -> list[TelemetryEventOut]:
    """Bulk-serialize TelemetryEvent rows with a single node-code lookup."""
    if not events:
        return []
    node_ids = {e.source_node_id for e in events} | {e.destination_node_id for e in events if e.destination_node_id}
    codes = dict(db.query(NetworkNode.id, NetworkNode.code).where(NetworkNode.id.in_(node_ids)).all())
    return [
        TelemetryEventOut(
            id=e.id,
            event_uid=e.event_uid,
            timestamp=e.timestamp,
            source_node_id=e.source_node_id,
            source_code=codes.get(e.source_node_id, "UNKNOWN"),
            destination_node_id=e.destination_node_id,
            destination_code=codes.get(e.destination_node_id) if e.destination_node_id else None,
            traffic_bytes=e.traffic_bytes,
            connection_frequency=e.connection_frequency,
            failed_connections=e.failed_connections,
            auth_failures=e.auth_failures,
            cpu_utilization=e.cpu_utilization,
            memory_utilization=e.memory_utilization,
            packet_loss_pct=e.packet_loss_pct,
            bytes_out_ratio=e.bytes_out_ratio,
            duration_ms=e.duration_ms,
            protocol=e.protocol,
            scenario_tag=e.scenario_tag,
            synthetic_label=e.synthetic_label,
        )
        for e in events
    ]


def detections_to_out(db: Session, detections: list[ThreatDetection]) -> list[ThreatDetectionOut]:
    """Bulk-serialize ThreatDetection rows without per-row N+1 queries."""
    if not detections:
        return []
    node_ids = {d.node_id for d in detections}
    det_ids = [d.id for d in detections]

    node_meta = {
        nid: (code, name)
        for nid, code, name in db.query(NetworkNode.id, NetworkNode.code, NetworkNode.name)
        .where(NetworkNode.id.in_(node_ids))
        .all()
    }
    direct_inc = dict(
        db.query(SecurityIncident.detection_id, SecurityIncident.id)
        .where(SecurityIncident.detection_id.in_(det_ids))
        .all()
    )

    missing_node_ids = {d.node_id for d in detections if d.id not in direct_inc}
    node_incidents: dict[int, list[tuple[int, object]]] = {}
    if missing_node_ids:
        for inc_id, nid, created_at in (
            db.query(SecurityIncident.id, SecurityIncident.node_id, SecurityIncident.created_at)
            .where(SecurityIncident.node_id.in_(missing_node_ids))
            .order_by(SecurityIncident.created_at.desc())
            .all()
        ):
            node_incidents.setdefault(nid, []).append((inc_id, created_at))

    out: list[ThreatDetectionOut] = []
    for det in detections:
        code, name = node_meta.get(det.node_id, ("UNKNOWN", "Unknown"))
        inc_id = direct_inc.get(det.id)
        if inc_id is None:
            for cand_id, created_at in node_incidents.get(det.node_id, ()):
                if created_at <= det.detected_at:
                    inc_id = cand_id
                    break
        payload = ThreatDetectionOut.model_validate(det)
        payload.node_code = code
        payload.node_name = name
        payload.incident_id = inc_id
        out.append(payload)
    return out


def incidents_to_out(db: Session, incidents: list[SecurityIncident]) -> list[SecurityIncidentOut]:
    """Bulk-serialize SecurityIncident rows without per-row N+1 queries."""
    if not incidents:
        return []
    node_ids = {i.node_id for i in incidents}
    det_ids = {i.detection_id for i in incidents}

    node_meta = {
        nid: (code, name, status)
        for nid, code, name, status in db.query(
            NetworkNode.id, NetworkNode.code, NetworkNode.name, NetworkNode.status
        )
        .where(NetworkNode.id.in_(node_ids))
        .all()
    }
    det_meta = {
        did: (cat, score)
        for did, cat, score in db.query(
            ThreatDetection.id, ThreatDetection.threat_category, ThreatDetection.anomaly_score
        )
        .where(ThreatDetection.id.in_(det_ids))
        .all()
    }

    out: list[SecurityIncidentOut] = []
    for inc in incidents:
        code, name, status = node_meta.get(inc.node_id, ("UNKNOWN", "Unknown", "unknown"))
        cat, score = det_meta.get(inc.detection_id, (None, None))
        payload = SecurityIncidentOut.model_validate(inc)
        payload.node_code = code
        payload.node_name = name
        payload.node_status = status
        payload.threat_category = cat
        payload.anomaly_score = score
        out.append(payload)
    return out


def list_zones_out(db: Session) -> list[NetworkZoneOut]:
    zones = list(db.scalars(select(NetworkZone).order_by(NetworkZone.security_level.desc(), NetworkZone.id)).all())
    if not zones:
        return []
    zone_ids = [z.id for z in zones]
    node_counts = dict(
        db.query(NetworkNode.zone_id, func.count(NetworkNode.id))
        .where(NetworkNode.zone_id.in_(zone_ids))
        .group_by(NetworkNode.zone_id)
        .all()
    )
    subnet_counts = dict(
        db.query(NetworkSubnet.zone_id, func.count(NetworkSubnet.id))
        .where(NetworkSubnet.zone_id.in_(zone_ids))
        .group_by(NetworkSubnet.zone_id)
        .all()
    )
    out = []
    for z in zones:
        item = NetworkZoneOut.model_validate(z)
        item.node_count = int(node_counts.get(z.id, 0))
        item.subnet_count = int(subnet_counts.get(z.id, 0))
        out.append(item)
    return out


def list_subnets_out(
    db: Session, zone_code: str | None = None, page: int = 1, page_size: int = 50
) -> tuple[list[NetworkSubnetOut], int]:
    query = select(NetworkSubnet)
    if zone_code:
        zone = db.scalar(select(NetworkZone).where(NetworkZone.code == zone_code))
        if not zone:
            return [], 0
        query = query.where(NetworkSubnet.zone_id == zone.id)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(query.order_by(NetworkSubnet.vlan_id, NetworkSubnet.id).offset((page - 1) * page_size).limit(page_size)).all()
    )
    if not rows:
        return [], int(total)

    sub_ids = [s.id for s in rows]
    zone_ids = {s.zone_id for s in rows}
    gw_ids = {s.gateway_node_id for s in rows if s.gateway_node_id}
    zone_codes = dict(db.query(NetworkZone.id, NetworkZone.code).where(NetworkZone.id.in_(zone_ids)).all())
    gw_codes = (
        dict(db.query(NetworkNode.id, NetworkNode.code).where(NetworkNode.id.in_(gw_ids)).all()) if gw_ids else {}
    )
    node_counts = dict(
        db.query(NetworkNode.subnet_id, func.count(NetworkNode.id))
        .where(NetworkNode.subnet_id.in_(sub_ids))
        .group_by(NetworkNode.subnet_id)
        .all()
    )
    out = []
    for s in rows:
        item = NetworkSubnetOut.model_validate(s)
        item.zone_code = zone_codes.get(s.zone_id, "")
        item.gateway_node_code = gw_codes.get(s.gateway_node_id) if s.gateway_node_id else None
        item.node_count = int(node_counts.get(s.id, 0))
        out.append(item)
    return out, int(total)


def list_departments_out(db: Session) -> list[DepartmentOut]:
    depts = list(db.scalars(select(Department).order_by(Department.criticality_tier.desc(), Department.id)).all())
    if not depts:
        return []
    dept_ids = [d.id for d in depts]
    asset_counts = dict(
        db.query(NetworkNode.department_id, func.count(NetworkNode.id))
        .where(NetworkNode.department_id.in_(dept_ids))
        .group_by(NetworkNode.department_id)
        .all()
    )
    out = []
    for d in depts:
        item = DepartmentOut.model_validate(d)
        item.asset_count = int(asset_counts.get(d.id, 0))
        out.append(item)
    return out


def get_topology_metadata_out(db: Session) -> TopologyMetadataOut:
    snap = db.scalar(select(TopologySnapshot).order_by(TopologySnapshot.id.desc()))
    if snap:
        return TopologyMetadataOut.model_validate(snap)
    return TopologyMetadataOut(
        version="0.0.0",
        seed=0,
        node_count=db.scalar(select(func.count(NetworkNode.id))) or 0,
        connection_count=db.scalar(select(func.count(NetworkConnection.id))) or 0,
        parameters={},
        created_at=None,
    )


def list_policies_out(
    db: Session,
    action: str | None = None,
    enabled: bool | None = None,
    page: int = 1,
    page_size: int = 50,
) -> tuple[list[SegmentationPolicyOut], int]:
    query = select(SegmentationPolicy)
    if action:
        query = query.where(SegmentationPolicy.action == action)
    if enabled is not None:
        query = query.where(SegmentationPolicy.enabled == enabled)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(SegmentationPolicy.priority.asc(), SegmentationPolicy.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    if not rows:
        return [], int(total)
    zone_ids = {r.source_zone_id for r in rows} | {r.target_zone_id for r in rows}
    zone_codes = dict(db.query(NetworkZone.id, NetworkZone.code).where(NetworkZone.id.in_(zone_ids)).all())
    out = []
    for r in rows:
        item = SegmentationPolicyOut.model_validate(r)
        item.source_zone_code = zone_codes.get(r.source_zone_id, "")
        item.target_zone_code = zone_codes.get(r.target_zone_id, "")
        out.append(item)
    return out, int(total)


def list_segmentation_violations_out(
    db: Session,
    policy_status: str | None = None,
    is_legacy: bool | None = None,
    page: int = 1,
    page_size: int = 50,
) -> tuple[list[NetworkConnectionOut], int]:
    query = select(NetworkConnection)
    if policy_status:
        query = query.where(NetworkConnection.policy_status == policy_status)
    else:
        query = query.where(NetworkConnection.policy_status.in_(("prohibited", "restricted", "unclassified")))
    if is_legacy is not None:
        query = query.where(NetworkConnection.is_legacy == is_legacy)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(NetworkConnection.id.asc()).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    return connections_to_out(db, rows), int(total)
