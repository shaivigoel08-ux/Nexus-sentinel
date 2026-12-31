"""Network topology and node intelligence API."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import sanitize_text, verify_analyst_token
from app.database.session import get_db
from app.models.sentinel import (
    AuditLog,
    NetworkConnection,
    NetworkNode,
    NetworkZone,
    SecurityIncident,
    TelemetryEvent,
    ThreatDetection,
    utcnow,
)
from app.schemas.sentinel import (
    ClassificationRunRequest,
    ConnectionRemediationRequest,
    NetworkConnectionOut,
    NetworkNodeOut,
    PolicyEvaluateRequest,
    TopologyResponse,
)
from app.services.queries import (
    build_topology,
    connections_to_out,
    get_topology_metadata_out,
    list_departments_out,
    list_policies_out,
    list_segmentation_violations_out,
    list_subnets_out,
    list_zones_out,
    node_to_out,
    nodes_to_out,
    paginate,
)
from app.twin.classification import classify_connections
from app.twin.policy import evaluate_policy
from app.twin.reachability import compute_reachability
from app.twin.remediation import apply_connection_remediation

router = APIRouter(prefix="/network", tags=["network"])


@router.get("/nodes")
def list_nodes(
    node_type: Optional[str] = Query(default=None, max_length=32),
    status: Optional[str] = Query(default=None, max_length=24),
    search: Optional[str] = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=100, ge=1, le=128),
    db: Session = Depends(get_db),
):
    query = select(NetworkNode)
    if node_type:
        query = query.where(NetworkNode.node_type == node_type)
    if status:
        query = query.where(NetworkNode.status == status)
    if search:
        pattern = f"%{search.strip()}%"
        query = query.where((NetworkNode.code.ilike(pattern)) | (NetworkNode.name.ilike(pattern)))
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(NetworkNode.tier, NetworkNode.id).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    return {
        "items": [item.model_dump(mode="json") for item in nodes_to_out(db, rows)],
        "pagination": {"total": total, "page": page, "page_size": page_size, "pages": max(1, (total + page_size - 1) // page_size)},
    }


@router.get("/nodes/{node_id}", response_model=NetworkNodeOut)
def get_node(node_id: int, db: Session = Depends(get_db)):
    node = db.get(NetworkNode, node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    return node_to_out(db, node)


@router.get("/nodes/{node_id}/intelligence")
def get_node_intelligence(node_id: int, db: Session = Depends(get_db)):
    node = db.get(NetworkNode, node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")

    connections = list(
        db.scalars(
            select(NetworkConnection).where(
                (NetworkConnection.source_id == node_id) | (NetworkConnection.target_id == node_id)
            )
        ).all()
    )
    other_ids = {conn.target_id if conn.source_id == node_id else conn.source_id for conn in connections}
    others = (
        {n.id: n for n in db.scalars(select(NetworkNode).where(NetworkNode.id.in_(other_ids))).all()}
        if other_ids
        else {}
    )
    connected_systems = []
    for conn in connections:
        other_id = conn.target_id if conn.source_id == node_id else conn.source_id
        other = others.get(other_id)
        if other:
            connected_systems.append(
                {
                    "id": other.id,
                    "code": other.code,
                    "name": other.name,
                    "node_type": other.node_type,
                    "status": other.status,
                    "risk_score": other.risk_score,
                    "link_type": conn.link_type,
                    "active": conn.active,
                }
            )

    events = db.scalars(
        select(TelemetryEvent).where(TelemetryEvent.source_node_id == node_id).order_by(TelemetryEvent.timestamp.desc()).limit(25)
    ).all()
    detections = db.scalars(
        select(ThreatDetection).where(ThreatDetection.node_id == node_id).order_by(ThreatDetection.detected_at.desc()).limit(25)
    ).all()
    incidents = db.scalars(
        select(SecurityIncident).where(SecurityIncident.node_id == node_id).order_by(SecurityIncident.created_at.desc()).limit(25)
    ).all()

    return {
        "node": node_to_out(db, node).model_dump(mode="json"),
        "connected_systems": connected_systems,
        "anomaly_history": [
            {
                "id": d.id,
                "detection_uid": d.detection_uid,
                "detected_at": d.detected_at.isoformat(),
                "anomaly_score": d.anomaly_score,
                "severity": d.severity,
                "threat_category": d.threat_category,
                "confidence": d.confidence,
                "model_version": d.model_version,
                "explanation": d.explanation,
            }
            for d in detections
        ],
        "recent_telemetry": [
            {
                "event_uid": e.event_uid,
                "timestamp": e.timestamp.isoformat(),
                "traffic_bytes": round(e.traffic_bytes, 1),
                "auth_failures": e.auth_failures,
                "packet_loss_pct": e.packet_loss_pct,
                "scenario_tag": e.scenario_tag,
                "synthetic_label": e.synthetic_label,
            }
            for e in events
        ],
        "associated_incidents": [
            {
                "id": i.id,
                "incident_uid": i.incident_uid,
                "title": i.title,
                "status": i.status,
                "severity": i.severity,
                "risk_score": i.risk_score,
                "created_at": i.created_at.isoformat(),
                "timeline": i.timeline or [],
            }
            for i in incidents
        ],
        "potential_exposure": {
            "criticality": node.criticality,
            "exposure": node.exposure,
            "direct_connections": len(connected_systems),
            "open_incidents": sum(1 for i in incidents if i.status in ("open", "investigating", "contained")),
            "confirmed_simulation_state": node.status in ("isolated", "recovered"),
            "note": "Suspicious status represents an ML anomaly indicator; isolated/recovered states represent confirmed simulated response actions.",
        },
        "generated_at": datetime.now(timezone.utc),
    }


@router.get("/connections")
def list_connections(
    active: Optional[bool] = Query(default=None),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
):
    query = select(NetworkConnection)
    if active is not None:
        query = query.where(NetworkConnection.active == active)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(query.order_by(NetworkConnection.id).offset((page - 1) * page_size).limit(page_size)).all()
    )
    return {
        "items": [item.model_dump(mode="json") for item in connections_to_out(db, rows)],
        "pagination": {"total": total, "page": page, "page_size": page_size, "pages": max(1, (total + page_size - 1) // page_size)},
    }


@router.get("/topology", response_model=TopologyResponse)
def topology(db: Session = Depends(get_db)):
    payload = build_topology(db)
    return {**payload, "generated_at": datetime.now(timezone.utc)}


@router.get("/zones")
def list_zones(db: Session = Depends(get_db)):
    items = [item.model_dump(mode="json") for item in list_zones_out(db)]
    return {"items": items, "total": len(items)}


@router.get("/summary")
def network_summary(db: Session = Depends(get_db)):
    nodes = list(db.scalars(select(NetworkNode)).all())
    conns = list(db.scalars(select(NetworkConnection)).all())
    status_counts: dict[str, int] = {}
    zone_counts: dict[str, int] = {}
    for n in nodes:
        status_counts[n.status] = status_counts.get(n.status, 0) + 1
        zone_counts[n.zone] = zone_counts.get(n.zone, 0) + 1
    policy_counts: dict[str, int] = {}
    active_links = 0
    blocked_links = 0
    for c in conns:
        ps = getattr(c, "policy_status", None) or "unclassified"
        policy_counts[ps] = policy_counts.get(ps, 0) + 1
        if c.active:
            active_links += 1
        else:
            blocked_links += 1
    return {
        "total_nodes": len(nodes),
        "total_assets": len(nodes),
        "total_connections": len(conns),
        "active_connections": active_links,
        "blocked_connections": blocked_links,
        "healthy_nodes": status_counts.get("healthy", 0),
        "suspicious_nodes": status_counts.get("suspicious", 0),
        "isolated_nodes": status_counts.get("isolated", 0),
        "recovering_nodes": status_counts.get("recovering", 0),
        "status_distribution": status_counts,
        "zone_distribution": zone_counts,
        "policy_distribution": policy_counts,
        "prohibited_connections": policy_counts.get("prohibited", 0),
        "restricted_connections": policy_counts.get("restricted", 0),
        "permitted_connections": policy_counts.get("permitted", 0),
        "unclassified_connections": policy_counts.get("unclassified", 0),
        "zone_count": len(zone_counts),
        "avg_risk_score": round(sum(n.risk_score for n in nodes) / len(nodes), 2) if nodes else 0.0,
        "synthetic_only": True,
    }


class AssetCreateRequest(BaseModel):
    code: str = Field(min_length=2, max_length=32)
    name: str = Field(min_length=2, max_length=120)
    node_type: str = Field(default="server", max_length=32)
    zone: str = Field(default="internal", max_length=32)
    criticality: int = Field(default=3, ge=1, le=5)
    exposure: float = Field(default=0.35, ge=0.0, le=1.0)
    synthetic_ip: Optional[str] = Field(default=None, max_length=45)
    hostname: Optional[str] = Field(default=None, max_length=120)
    os_name: Optional[str] = Field(default=None, max_length=64)
    owner: Optional[str] = Field(default=None, max_length=64)
    tier: int = Field(default=2, ge=1, le=5)
    monitoring_level: str = Field(default="standard", max_length=24)


class AssetPatchRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    status: Optional[str] = Field(default=None, max_length=24)
    zone: Optional[str] = Field(default=None, max_length=32)
    criticality: Optional[int] = Field(default=None, ge=1, le=5)
    exposure: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    monitoring_level: Optional[str] = Field(default=None, max_length=24)
    lifecycle_status: Optional[str] = Field(default=None, max_length=24)
    owner: Optional[str] = Field(default=None, max_length=64)


@router.get("/assets")
def list_assets(
    node_type: Optional[str] = Query(default=None, max_length=32),
    status: Optional[str] = Query(default=None, max_length=24),
    zone: Optional[str] = Query(default=None, max_length=32),
    search: Optional[str] = Query(default=None, max_length=64),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=100, ge=1, le=128),
    db: Session = Depends(get_db),
):
    query = select(NetworkNode)
    if node_type:
        query = query.where(NetworkNode.node_type == node_type)
    if status:
        query = query.where(NetworkNode.status == status)
    if zone:
        query = query.where(NetworkNode.zone == zone)
    if search:
        pattern = f"%{search.strip()}%"
        query = query.where((NetworkNode.code.ilike(pattern)) | (NetworkNode.name.ilike(pattern)))
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(NetworkNode.tier, NetworkNode.id).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    items = []
    for item in nodes_to_out(db, rows):
        d = item.model_dump(mode="json")
        d.setdefault("monitoring_level", "standard")
        items.append(d)
    return {
        "items": items,
        "pagination": paginate(total, page, page_size),
    }


@router.post("/assets", status_code=201)
def create_asset(
    payload: AssetCreateRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    code = sanitize_text(payload.code, 32, "code").upper().replace(" ", "-")
    name = sanitize_text(payload.name, 120, "name")
    existing = db.scalar(select(NetworkNode).where(NetworkNode.code == code))
    if existing:
        raise HTTPException(status_code=409, detail=f"Asset with code '{code}' already exists")
    node_count = db.scalar(select(func.count(NetworkNode.id))) or 0
    zone_obj = db.scalar(select(NetworkZone).where(NetworkZone.code == payload.zone))
    ip_addr = payload.synthetic_ip or f"10.240.{(node_count // 250) % 250}.{(node_count % 250) + 10}"
    node = NetworkNode(
        code=code,
        name=name,
        node_type=payload.node_type,
        status="healthy",
        zone=payload.zone,
        zone_id=zone_obj.id if zone_obj else None,
        criticality=payload.criticality,
        exposure=payload.exposure,
        synthetic_ip=ip_addr,
        risk_score=round(payload.exposure * payload.criticality * 12.0, 2),
        tier=payload.tier,
        hostname=payload.hostname or f"{code.lower()}.sentinel.local",
        os_name=payload.os_name or "Linux 6.x",
        owner=payload.owner or "secops",
        lifecycle_status="active",
        updated_at=utcnow(),
    )
    db.add(node)
    db.flush()
    db.add(
        AuditLog(
            actor=actor,
            action="network.asset_created",
            target_type="network_node",
            target_id=node.code,
            outcome="success",
            details={"node_type": node.node_type, "zone": node.zone, "synthetic_ip": node.synthetic_ip},
        )
    )
    db.commit()
    db.refresh(node)
    out = node_to_out(db, node).model_dump(mode="json")
    out["monitoring_level"] = payload.monitoring_level
    return out


@router.patch("/assets/{node_id}")
def update_asset(
    node_id: int,
    payload: AssetPatchRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    node = db.get(NetworkNode, node_id)
    if not node:
        raise HTTPException(status_code=404, detail="Asset not found")
    changes: dict[str, object] = {}
    if payload.name is not None:
        node.name = sanitize_text(payload.name, 120, "name")
        changes["name"] = node.name
    if payload.status is not None:
        node.status = sanitize_text(payload.status, 24, "status")
        changes["status"] = node.status
    if payload.zone is not None:
        node.zone = sanitize_text(payload.zone, 32, "zone")
        changes["zone"] = node.zone
    if payload.criticality is not None:
        node.criticality = payload.criticality
        changes["criticality"] = node.criticality
    if payload.exposure is not None:
        node.exposure = payload.exposure
        changes["exposure"] = node.exposure
    if payload.lifecycle_status is not None:
        node.lifecycle_status = sanitize_text(payload.lifecycle_status, 24, "lifecycle_status")
        changes["lifecycle_status"] = node.lifecycle_status
    if payload.owner is not None:
        node.owner = sanitize_text(payload.owner, 64, "owner")
        changes["owner"] = node.owner
    if payload.monitoring_level is not None:
        changes["monitoring_level"] = sanitize_text(payload.monitoring_level, 24, "monitoring_level")
    node.updated_at = utcnow()
    db.add(
        AuditLog(
            actor=actor,
            action="network.asset_updated",
            target_type="network_node",
            target_id=node.code,
            outcome="success",
            details=changes,
        )
    )
    db.commit()
    db.refresh(node)
    out = node_to_out(db, node).model_dump(mode="json")
    out["monitoring_level"] = payload.monitoring_level or "standard"
    return out


@router.get("/subnets")
def list_subnets(
    zone_code: Optional[str] = Query(default=None, max_length=32),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    items, total = list_subnets_out(db, zone_code=zone_code, page=page, page_size=page_size)
    return {
        "items": [item.model_dump(mode="json") for item in items],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/departments")
def list_departments(db: Session = Depends(get_db)):
    items = [item.model_dump(mode="json") for item in list_departments_out(db)]
    return {"items": items, "total": len(items)}


@router.get("/topology/metadata")
def topology_metadata(db: Session = Depends(get_db)):
    return get_topology_metadata_out(db).model_dump(mode="json")


@router.get("/policies")
def list_policies(
    action: Optional[str] = Query(default=None, pattern="^(allow|restrict|deny)$"),
    enabled: Optional[bool] = Query(default=None),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    items, total = list_policies_out(db, action=action, enabled=enabled, page=page, page_size=page_size)
    return {
        "items": [item.model_dump(mode="json") for item in items],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/segmentation/violations")
def list_segmentation_violations(
    policy_status: Optional[str] = Query(default=None, pattern="^(permitted|restricted|prohibited|unclassified)$"),
    is_legacy: Optional[bool] = Query(default=None),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    items, total = list_segmentation_violations_out(
        db, policy_status=policy_status, is_legacy=is_legacy, page=page, page_size=page_size
    )
    return {
        "items": [item.model_dump(mode="json") for item in items],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/reachability")
def reachability(
    source: str = Query(min_length=1, max_length=32),
    destination: str = Query(min_length=1, max_length=32),
    mode: str = Query(default="effective", pattern="^(effective|permitted_only|policy_compliant)$"),
    protocol: Optional[str] = Query(default=None, max_length=24),
    destination_port: Optional[int] = Query(default=None, ge=1, le=65535),
    max_hops: int = Query(default=4, ge=1, le=6),
    max_paths: int = Query(default=5, ge=1, le=20),
    db: Session = Depends(get_db),
):
    result = compute_reachability(
        db,
        source=source,
        destination=destination,
        mode=mode,  # type: ignore[arg-type]
        protocol=protocol,
        destination_port=destination_port,
        max_hops=max_hops,
        max_paths=max_paths,
    )
    return result.to_dict()


@router.post("/policies/evaluate")
def evaluate_segmentation_policy(
    payload: PolicyEvaluateRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    verify_analyst_token(payload.approval_token or x_analyst_token)
    actor = sanitize_text(payload.actor, 64, "actor")
    src = db.scalar(select(NetworkNode).where(NetworkNode.code == payload.source_code))
    dst = db.scalar(select(NetworkNode).where(NetworkNode.code == payload.destination_code))
    if not src or not dst:
        raise HTTPException(status_code=404, detail="Source or destination node not found")

    result = evaluate_policy(
        db,
        source_node=src,
        destination_node=dst,
        protocol=payload.protocol,
        destination_port=payload.destination_port,
        direction=payload.direction,
        source_trust_level=payload.source_trust_level,
    )
    out = result.to_dict()
    out["evaluated_at"] = result.evaluated_at.isoformat()
    out["persisted_audit"] = False

    if payload.persist_audit:
        db.add(
            AuditLog(
                actor=actor,
                action="network.policy_evaluated",
                target_type="network_pair",
                target_id=f"{src.code}->{dst.code}",
                outcome="success",
                details={
                    "source_code": src.code,
                    "destination_code": dst.code,
                    "policy_status": result.policy_status,
                    "matched_rule_uid": result.matched_rule_uid,
                    "protocol": payload.protocol,
                    "destination_port": payload.destination_port,
                },
            )
        )
        db.commit()
        out["persisted_audit"] = True
    return out


@router.post("/segmentation/classify")
def classify_segmentation_connections(
    payload: ClassificationRunRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    verify_analyst_token(payload.approval_token or x_analyst_token)
    actor = sanitize_text(payload.actor, 64, "actor")
    try:
        summary = classify_connections(
            db,
            batch_size=payload.batch_size,
            offset=payload.offset,
            reevaluate=payload.reevaluate,
            mark_legacy=payload.mark_legacy,
            commit=False,
        )
        db.add(
            AuditLog(
                actor=actor,
                action="network.classify_connections",
                target_type="network_connections",
                target_id="batch",
                outcome="success",
                details={
                    "total_evaluated": summary.total_evaluated,
                    "permitted": summary.permitted,
                    "restricted": summary.restricted,
                    "prohibited": summary.prohibited,
                    "unclassified": summary.unclassified,
                    "reevaluate": payload.reevaluate,
                },
            )
        )
        db.commit()
    except Exception:
        db.rollback()
        raise
    return summary.to_dict()


@router.post("/connections/{connection_id}/remediate")
def remediate_connection(
    connection_id: int,
    payload: ConnectionRemediationRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    result = apply_connection_remediation(
        db,
        connection_id=connection_id,
        action_type=payload.action_type,
        approval_token=payload.approval_token or x_analyst_token,
        actor=payload.actor,
        reason=payload.reason,
        expected_enforcement_state=payload.expected_enforcement_state,
        commit=True,
    )
    out = result.to_dict()
    out["timestamp"] = result.timestamp.isoformat()
    return out
