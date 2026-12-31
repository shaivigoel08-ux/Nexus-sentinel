"""ML threat detection API with PostgreSQL-persisted rules and authenticated alert triage."""

from __future__ import annotations

import uuid
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import sanitize_text, verify_analyst_token
from app.database.session import get_db
from app.models.sentinel import AuditLog, DetectionRule, NetworkNode, ThreatDetection, utcnow
from app.schemas.sentinel import ThreatDetectionOut
from app.services.queries import detection_to_out, detections_to_out, paginate

router = APIRouter(prefix="/detection", tags=["detection"])

_DEFAULT_RULES: tuple[dict, ...] = (
    {
        "rule_uid": "RULE-AUTH-BURST",
        "name": "Credential Stuffing / Auth Failure Burst",
        "category": "credential_attack",
        "severity": "HIGH",
        "enabled": True,
        "threshold": 12.0,
        "metric": "auth_failures",
        "description": "Detects repeated authentication failures within a short telemetry window.",
    },
    {
        "rule_uid": "RULE-EXFIL-SPIKE",
        "name": "Outbound Data Exfiltration Spike",
        "category": "data_exfiltration",
        "severity": "CRITICAL",
        "enabled": True,
        "threshold": 500000.0,
        "metric": "traffic_bytes",
        "description": "Flags anomalous outbound byte volume exceeding baseline threshold.",
    },
    {
        "rule_uid": "RULE-LATERAL-SCAN",
        "name": "Lateral Movement / Port Scan Pattern",
        "category": "lateral_movement",
        "severity": "HIGH",
        "enabled": True,
        "threshold": 0.72,
        "metric": "anomaly_score",
        "description": "Identifies east-west probing across internal network zones.",
    },
)


def _rule_to_dict(rule: DetectionRule) -> dict:
    return {
        "rule_uid": rule.rule_uid,
        "name": rule.name,
        "category": rule.category,
        "severity": rule.severity,
        "enabled": rule.enabled,
        "threshold": rule.threshold,
        "metric": rule.metric,
        "description": rule.description,
        "updated_at": rule.updated_at.isoformat() if rule.updated_at else None,
    }


def _ensure_default_rules(db: Session) -> None:
    existing = set(db.scalars(select(DetectionRule.rule_uid)).all())
    added = False
    for spec in _DEFAULT_RULES:
        if spec["rule_uid"] not in existing:
            db.add(DetectionRule(**spec))
            added = True
    if added:
        db.commit()


class DetectionRulePayload(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    category: str = Field(default="anomaly", max_length=64)
    severity: str = Field(default="HIGH", max_length=16)
    enabled: bool = True
    threshold: float = Field(default=0.7, ge=0.0)
    metric: str = Field(default="anomaly_score", max_length=64)
    description: str = Field(default="", max_length=400)


class DetectionRulePatch(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    category: Optional[str] = Field(default=None, max_length=64)
    severity: Optional[str] = Field(default=None, max_length=16)
    enabled: Optional[bool] = None
    threshold: Optional[float] = Field(default=None, ge=0.0)
    metric: Optional[str] = Field(default=None, max_length=64)
    description: Optional[str] = Field(default=None, max_length=400)


class ThreatAckRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=300)
    alert_status: Optional[str] = Field(default="acknowledged", max_length=32)


@router.get("/rules")
def list_rules(db: Session = Depends(get_db)):
    _ensure_default_rules(db)
    rows = list(db.scalars(select(DetectionRule).order_by(DetectionRule.id)).all())
    return {"items": [_rule_to_dict(r) for r in rows], "total": len(rows)}


@router.post("/rules", status_code=201)
def create_rule(
    payload: DetectionRulePayload,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    rule_uid = f"RULE-{uuid.uuid4().hex[:8].upper()}"
    rule = DetectionRule(
        rule_uid=rule_uid,
        name=sanitize_text(payload.name, 120, "name"),
        category=payload.category,
        severity=payload.severity.upper(),
        enabled=payload.enabled,
        threshold=payload.threshold,
        metric=payload.metric,
        description=payload.description.strip(),
        updated_at=utcnow(),
    )
    db.add(rule)
    db.add(AuditLog(actor=actor, action="detection.rule_created", target_type="detection_rule", target_id=rule_uid, outcome="success", details={"name": rule.name}))
    db.commit()
    db.refresh(rule)
    return _rule_to_dict(rule)


@router.patch("/rules/{rule_uid}")
def update_rule(
    rule_uid: str,
    payload: DetectionRulePatch,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    _ensure_default_rules(db)
    rule = db.scalar(select(DetectionRule).where(DetectionRule.rule_uid == rule_uid))
    if not rule:
        raise HTTPException(status_code=404, detail="Detection rule not found")
    data = payload.model_dump(exclude_none=True)
    if "severity" in data:
        data["severity"] = str(data["severity"]).upper()
    if "name" in data:
        data["name"] = sanitize_text(str(data["name"]), 120, "name")
    for k, v in data.items():
        setattr(rule, k, v)
    rule.updated_at = utcnow()
    db.add(AuditLog(actor=actor, action="detection.rule_updated", target_type="detection_rule", target_id=rule_uid, outcome="success", details={"fields": list(data.keys())}))
    db.commit()
    db.refresh(rule)
    return _rule_to_dict(rule)


@router.delete("/rules/{rule_uid}")
def delete_rule(
    rule_uid: str,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    rule = db.scalar(select(DetectionRule).where(DetectionRule.rule_uid == rule_uid))
    if not rule:
        raise HTTPException(status_code=404, detail="Detection rule not found")
    db.delete(rule)
    db.add(AuditLog(actor=actor, action="detection.rule_deleted", target_type="detection_rule", target_id=rule_uid, outcome="success", details={}))
    db.commit()
    return {"deleted": True, "rule_uid": rule_uid}


@router.post("/threats/{threat_id}/acknowledge", response_model=ThreatDetectionOut)
def acknowledge_threat(
    threat_id: int,
    payload: ThreatAckRequest | None = None,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    detection = db.get(ThreatDetection, threat_id)
    if not detection:
        raise HTTPException(status_code=404, detail="Threat detection not found")
    detection.alert_status = "acknowledged"
    if payload and payload.note:
        detection.triage_note = sanitize_text(payload.note, 300, "note")
    db.add(
        AuditLog(
            actor=actor,
            action="detection.threat_acknowledged",
            target_type="threat_detection",
            target_id=detection.detection_uid,
            outcome="success",
            details={"alert_status": detection.alert_status},
        )
    )
    db.commit()
    db.refresh(detection)
    return detection_to_out(db, detection)


@router.patch("/threats/{threat_id}", response_model=ThreatDetectionOut)
def patch_threat(
    threat_id: int,
    payload: ThreatAckRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    detection = db.get(ThreatDetection, threat_id)
    if not detection:
        raise HTTPException(status_code=404, detail="Threat detection not found")
    if payload.alert_status:
        detection.alert_status = sanitize_text(payload.alert_status, 32, "alert_status")
    if payload.note is not None:
        detection.triage_note = sanitize_text(payload.note, 300, "note") if payload.note else None
    db.add(
        AuditLog(
            actor=actor,
            action="detection.threat_updated",
            target_type="threat_detection",
            target_id=detection.detection_uid,
            outcome="success",
            details={"alert_status": detection.alert_status},
        )
    )
    db.commit()
    db.refresh(detection)
    return detection_to_out(db, detection)


@router.get("/threats")
def list_threats(
    severity: Optional[str] = Query(default=None, max_length=16),
    category: Optional[str] = Query(default=None, max_length=64),
    node_code: Optional[str] = Query(default=None, max_length=32),
    page: int = Query(default=1, ge=1, le=200),
    page_size: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
):
    query = select(ThreatDetection)
    if severity:
        query = query.where(ThreatDetection.severity == severity.upper())
    if category:
        query = query.where(ThreatDetection.threat_category == category)
    if node_code:
        node = db.scalar(select(NetworkNode).where(NetworkNode.code == node_code))
        if not node:
            raise HTTPException(status_code=404, detail="Node not found")
        query = query.where(ThreatDetection.node_id == node.id)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(
        db.scalars(
            query.order_by(ThreatDetection.detected_at.desc()).offset((page - 1) * page_size).limit(page_size)
        ).all()
    )
    return {
        "items": [item.model_dump(mode="json") for item in detections_to_out(db, rows)],
        "pagination": paginate(total, page, page_size),
    }


@router.get("/stats")
def detection_stats(db: Session = Depends(get_db)):
    from app.ml.detector import get_detector

    total = db.scalar(select(func.count(ThreatDetection.id))) or 0
    rows = db.query(ThreatDetection.severity, func.count(ThreatDetection.id)).group_by(ThreatDetection.severity).all()
    mean_score = db.scalar(select(func.avg(ThreatDetection.anomaly_score))) or 0.0
    return {
        "total_detections": total,
        "severity_distribution": {level: 0 for level in ("LOW", "MEDIUM", "HIGH", "CRITICAL")}
        | {level: int(count) for level, count in rows},
        "mean_anomaly_score": round(float(mean_score), 4),
        "model": get_detector().metadata(),
        "synthetic_only": True,
    }


@router.get("/threats/{threat_id}", response_model=ThreatDetectionOut)
def get_threat(threat_id: int, db: Session = Depends(get_db)):
    detection = db.get(ThreatDetection, threat_id)
    if not detection:
        raise HTTPException(status_code=404, detail="Threat detection not found")
    return detection_to_out(db, detection)
