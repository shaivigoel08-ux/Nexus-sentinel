"""Network topology and node intelligence API."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import sanitize_text, verify_analyst_token
from app.database.session import get_db
from app.models.sentinel import AuditLog, NetworkConnection, NetworkNode, SecurityIncident, TelemetryEvent, ThreatDetection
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
def evaluate_segmentation_policy(payload: PolicyEvaluateRequest, db: Session = Depends(get_db)):
    verify_analyst_token(payload.approval_token)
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
def classify_segmentation_connections(payload: ClassificationRunRequest, db: Session = Depends(get_db)):
    verify_analyst_token(payload.approval_token)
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
    db: Session = Depends(get_db),
):
    result = apply_connection_remediation(
        db,
        connection_id=connection_id,
        action_type=payload.action_type,
        approval_token=payload.approval_token,
        actor=payload.actor,
        reason=payload.reason,
        expected_enforcement_state=payload.expected_enforcement_state,
        commit=True,
    )
    out = result.to_dict()
    out["timestamp"] = result.timestamp.isoformat()
    return out
