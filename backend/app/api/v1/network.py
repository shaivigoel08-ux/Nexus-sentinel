"""Network topology and node intelligence API."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.sentinel import NetworkConnection, NetworkNode, SecurityIncident, TelemetryEvent, ThreatDetection
from app.schemas.sentinel import NetworkConnectionOut, NetworkNodeOut, TopologyResponse
from app.services.queries import (
    build_topology,
    connections_to_out,
    node_to_out,
    nodes_to_out,
)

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
