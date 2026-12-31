"""SOAR Playbooks, Runs, and Sandbox Controls API (PostgreSQL-persisted, simulated execution only)."""

from __future__ import annotations

import uuid
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import sanitize_text, verify_analyst_token
from app.database.session import get_db
from app.models.sentinel import AuditLog, SoarPlaybook, SoarPlaybookRun, utcnow

router = APIRouter(prefix="/soar", tags=["soar"])

_DEFAULT_PLAYBOOKS: tuple[dict, ...] = (
    {
        "playbook_uid": "PB-CONTAIN-CRED",
        "name": "Credential Compromise Containment",
        "description": "Simulated containment playbook: revoke synthetic session tokens and elevate endpoint monitoring.",
        "trigger_category": "credential_attack",
        "severity_threshold": "HIGH",
        "enabled": True,
        "requires_approval": True,
        "steps_json": [
            {"order": 1, "action_type": "elevate_monitoring", "label": "Elevate telemetry sampling"},
            {"order": 2, "action_type": "revoke_sessions", "label": "Revoke synthetic auth sessions"},
            {"order": 3, "action_type": "isolate_node", "label": "Isolate affected asset (simulated)"},
        ],
        "simulated_only": True,
    },
    {
        "playbook_uid": "PB-EXFIL-BLOCK",
        "name": "Exfiltration Egress Quarantine",
        "description": "Simulated egress block and forensic capture for anomalous outbound spikes.",
        "trigger_category": "data_exfiltration",
        "severity_threshold": "CRITICAL",
        "enabled": True,
        "requires_approval": True,
        "steps_json": [
            {"order": 1, "action_type": "block_egress", "label": "Block anomalous egress link (simulated)"},
            {"order": 2, "action_type": "capture_snapshot", "label": "Record synthetic telemetry snapshot"},
        ],
        "simulated_only": True,
    },
)


def _playbook_to_dict(pb: SoarPlaybook) -> dict:
    return {
        "playbook_uid": pb.playbook_uid,
        "name": pb.name,
        "description": pb.description,
        "trigger_category": pb.trigger_category,
        "severity_threshold": pb.severity_threshold,
        "enabled": pb.enabled,
        "requires_approval": pb.requires_approval,
        "steps": pb.steps_json or [],
        "simulated_only": True,
        "updated_at": pb.updated_at.isoformat() if pb.updated_at else None,
    }


def _run_to_dict(run: SoarPlaybookRun) -> dict:
    return {
        "run_uid": run.run_uid,
        "playbook_uid": run.playbook_uid,
        "playbook_name": run.playbook_name,
        "status": run.status,
        "actor": run.actor,
        "target_ref": run.target_ref,
        "incident_uid": run.incident_uid,
        "note": run.note,
        "steps_executed": run.steps_executed,
        "executed_at": run.executed_at.isoformat() if run.executed_at else None,
        "rolled_back_at": run.rolled_back_at.isoformat() if run.rolled_back_at else None,
        "simulated": True,
    }


def _ensure_default_playbooks(db: Session) -> None:
    existing = set(db.scalars(select(SoarPlaybook.playbook_uid)).all())
    added = False
    for spec in _DEFAULT_PLAYBOOKS:
        if spec["playbook_uid"] not in existing:
            db.add(SoarPlaybook(**spec))
            added = True
    if added:
        db.commit()


class PlaybookCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    trigger_category: str = Field(default="anomaly", max_length=64)
    severity_threshold: str = Field(default="HIGH", max_length=16)
    enabled: bool = True
    requires_approval: bool = True
    steps: list[dict] = Field(default_factory=list)


class PlaybookPatchRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    trigger_category: Optional[str] = Field(default=None, max_length=64)
    severity_threshold: Optional[str] = Field(default=None, max_length=16)
    enabled: Optional[bool] = None
    requires_approval: Optional[bool] = None
    steps: Optional[list[dict]] = None


class PlaybookExecuteRequest(BaseModel):
    target_ref: Optional[str] = Field(default=None, max_length=120)
    incident_uid: Optional[str] = Field(default=None, max_length=64)
    note: Optional[str] = Field(default=None, max_length=300)


@router.get("/playbooks")
def list_playbooks(db: Session = Depends(get_db)):
    _ensure_default_playbooks(db)
    rows = list(db.scalars(select(SoarPlaybook).order_by(SoarPlaybook.id)).all())
    return {"items": [_playbook_to_dict(r) for r in rows], "total": len(rows), "simulated_only": True}


@router.post("/playbooks", status_code=201)
def create_playbook(
    payload: PlaybookCreateRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    uid = f"PB-{uuid.uuid4().hex[:8].upper()}"
    pb = SoarPlaybook(
        playbook_uid=uid,
        name=sanitize_text(payload.name, 120, "name"),
        description=payload.description.strip(),
        trigger_category=payload.trigger_category,
        severity_threshold=payload.severity_threshold.upper(),
        enabled=payload.enabled,
        requires_approval=payload.requires_approval,
        steps_json=payload.steps,
        simulated_only=True,
        updated_at=utcnow(),
    )
    db.add(pb)
    db.add(AuditLog(actor=actor, action="soar.playbook_created", target_type="soar_playbook", target_id=uid, outcome="success", details={"name": pb.name, "simulated": True}))
    db.commit()
    db.refresh(pb)
    return _playbook_to_dict(pb)


@router.patch("/playbooks/{playbook_uid}")
def update_playbook(
    playbook_uid: str,
    payload: PlaybookPatchRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    _ensure_default_playbooks(db)
    pb = db.scalar(select(SoarPlaybook).where(SoarPlaybook.playbook_uid == playbook_uid))
    if not pb:
        raise HTTPException(status_code=404, detail="Playbook not found")
    data = payload.model_dump(exclude_none=True)
    if "name" in data:
        pb.name = sanitize_text(str(data["name"]), 120, "name")
    if "description" in data:
        pb.description = str(data["description"]).strip()
    if "trigger_category" in data:
        pb.trigger_category = str(data["trigger_category"])
    if "severity_threshold" in data:
        pb.severity_threshold = str(data["severity_threshold"]).upper()
    if "enabled" in data:
        pb.enabled = bool(data["enabled"])
    if "requires_approval" in data:
        pb.requires_approval = bool(data["requires_approval"])
    if "steps" in data:
        pb.steps_json = list(data["steps"])
    pb.updated_at = utcnow()
    db.add(AuditLog(actor=actor, action="soar.playbook_updated", target_type="soar_playbook", target_id=playbook_uid, outcome="success", details={"fields": list(data.keys()), "simulated": True}))
    db.commit()
    db.refresh(pb)
    return _playbook_to_dict(pb)


@router.delete("/playbooks/{playbook_uid}")
def delete_playbook(
    playbook_uid: str,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    pb = db.scalar(select(SoarPlaybook).where(SoarPlaybook.playbook_uid == playbook_uid))
    if not pb:
        raise HTTPException(status_code=404, detail="Playbook not found")
    db.delete(pb)
    db.add(AuditLog(actor=actor, action="soar.playbook_deleted", target_type="soar_playbook", target_id=playbook_uid, outcome="success", details={"simulated": True}))
    db.commit()
    return {"deleted": True, "playbook_uid": playbook_uid}


@router.post("/playbooks/{playbook_uid}/execute")
def execute_playbook(
    playbook_uid: str,
    payload: PlaybookExecuteRequest | None = None,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    _ensure_default_playbooks(db)
    pb = db.scalar(select(SoarPlaybook).where(SoarPlaybook.playbook_uid == playbook_uid))
    if not pb:
        raise HTTPException(status_code=404, detail="Playbook not found")
    run_uid = f"PBR-{uuid.uuid4().hex[:8].upper()}"
    run = SoarPlaybookRun(
        run_uid=run_uid,
        playbook_uid=playbook_uid,
        playbook_name=pb.name,
        status="executed",
        actor=actor,
        target_ref=(payload.target_ref if payload else None) or "sandbox",
        incident_uid=payload.incident_uid if payload else None,
        note=payload.note if payload else None,
        steps_executed=len(pb.steps_json or []),
        simulated=True,
        executed_at=utcnow(),
    )
    db.add(run)
    db.add(AuditLog(actor=actor, action="soar.playbook_executed", target_type="soar_playbook_run", target_id=run_uid, outcome="success", details={"playbook_uid": playbook_uid, "simulated": True}))
    db.commit()
    db.refresh(run)
    return _run_to_dict(run)


@router.get("/playbook-runs")
def list_playbook_runs(db: Session = Depends(get_db)):
    rows = list(db.scalars(select(SoarPlaybookRun).order_by(SoarPlaybookRun.executed_at.desc()).limit(100)).all())
    return {"items": [_run_to_dict(r) for r in rows], "total": len(rows), "simulated_only": True}


@router.post("/playbook-runs/{run_uid}/rollback")
def rollback_playbook_run(
    run_uid: str,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    run = db.scalar(select(SoarPlaybookRun).where(SoarPlaybookRun.run_uid == run_uid))
    if not run:
        raise HTTPException(status_code=404, detail="Playbook run not found")
    if run.status == "rolled_back":
        raise HTTPException(status_code=409, detail="Playbook run is already rolled back")
    run.status = "rolled_back"
    run.rolled_back_at = utcnow()
    db.add(AuditLog(actor=actor, action="soar.playbook_run_rolled_back", target_type="soar_playbook_run", target_id=run_uid, outcome="success", details={"simulated": True}))
    db.commit()
    return {
        "status": "rolled_back",
        "run_uid": run_uid,
        "rolled_back_executions": [run_uid],
        "simulated": True,
    }


@router.get("/controls")
def list_sandbox_controls():
    return {
        "items": [
            {
                "control_id": "sandbox_only_mode",
                "label": "Synthetic Sandbox Enforcement",
                "status": "active",
                "description": "All containment and playbook actions are strictly simulated; no real infrastructure is modified.",
            },
            {
                "control_id": "human_approval_gate",
                "label": "Analyst Token Approval Gate",
                "status": "active",
                "description": "High-impact actions require a valid X-Analyst-Token credential.",
            },
            {
                "control_id": "audit_ledger",
                "label": "Immutable Audit Recording",
                "status": "active",
                "description": "Every playbook execution and rollback writes an AuditLog entry.",
            },
        ],
        "simulated_only": True,
    }
