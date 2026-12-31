"""Simulation lifecycle API with persisted custom scenarios, speed control, and session replay."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import sanitize_text, verify_analyst_token
from app.database.session import get_db
from app.models.sentinel import AuditLog, CustomSimulationScenario, SimulationSession, utcnow
from app.schemas.sentinel import SimulationStartRequest, SimulationStatusOut
from app.simulation.engine import engine
from app.simulation.scenarios import SCENARIO_CATALOG

router = APIRouter(prefix="/simulation", tags=["simulation"])


def _require_analyst(x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token")) -> str:
    return verify_analyst_token(x_analyst_token)


class SeedRequest(BaseModel):
    seed: int = Field(default=42, ge=0, le=2**31 - 1)


class SpeedRequest(BaseModel):
    speed_multiplier: float = Field(default=1.0, ge=0.25, le=10.0)


class ReplayRequest(BaseModel):
    session_id: Optional[str] = None
    seed: Optional[int] = Field(default=None, ge=0, le=2**31 - 1)


class CustomScenarioRequest(BaseModel):
    key: str = Field(min_length=2, max_length=48)
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=300)
    expected_category: str = Field(default="anomaly", max_length=64)
    default_target: Optional[str] = None


@router.post("/start", response_model=SimulationStatusOut)
async def start(
    request: SimulationStartRequest | None = None,
    _actor: str = Depends(_require_analyst),
):
    if request is None:
        return await engine.start("credential_storm", None, 42)
    return await engine.start(request.scenario, request.target_node_code, request.seed)


@router.post("/stop", response_model=SimulationStatusOut)
async def stop(_actor: str = Depends(_require_analyst)):
    return await engine.pause()


@router.post("/pause", response_model=SimulationStatusOut)
async def pause(_actor: str = Depends(_require_analyst)):
    return await engine.pause()


@router.post("/resume", response_model=SimulationStatusOut)
async def resume(_actor: str = Depends(_require_analyst)):
    return await engine.resume()


@router.post("/reset", response_model=SimulationStatusOut)
async def reset(
    request: SeedRequest | None = None,
    _actor: str = Depends(_require_analyst),
):
    return await engine.reset(seed=request.seed if request else 42)


@router.post("/speed", response_model=SimulationStatusOut)
def set_speed(
    request: SpeedRequest,
    _actor: str = Depends(_require_analyst),
    db: Session = Depends(get_db),
):
    engine.set_speed(request.speed_multiplier)
    return engine.status(db)


@router.post("/replay", response_model=SimulationStatusOut)
async def replay(
    request: ReplayRequest,
    _actor: str = Depends(_require_analyst),
):
    try:
        return await engine.replay_session(request.session_id, request.seed)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/runs")
def list_runs(limit: int = Query(default=15, ge=1, le=50), db: Session = Depends(get_db)):
    rows = list(db.scalars(select(SimulationSession).order_by(SimulationSession.id.desc()).limit(limit)).all())
    items = [
        {
            "session_id": s.session_uid,
            "scenario": s.scenario,
            "status": s.status,
            "tick_count": s.events_processed,
            "seed": s.seed,
            "speed_multiplier": engine._speed_multiplier,
            "updated_at": (s.ended_at or s.paused_at or s.started_at or datetime.now(timezone.utc)).isoformat(),
        }
        for s in rows
    ]
    return {"items": items, "total": len(items)}


@router.get("/report")
def latest_report(db: Session = Depends(get_db)):
    st = engine.status(db)
    return {
        "session_id": st.get("session_uid", "SIM-CURRENT"),
        "scenario": st.get("scenario", "normal"),
        "status": st.get("status", "idle"),
        "tick_count": st.get("events_processed", 0),
        "speed_multiplier": st.get("speed_multiplier", 1.0),
        "effective_tick_seconds": st.get("effective_tick_seconds", st.get("tick_seconds")),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "synthetic_only": True,
    }


@router.get("/runs/{run_id}/report")
def run_report(run_id: str, db: Session = Depends(get_db)):
    session = db.scalar(select(SimulationSession).where(SimulationSession.session_uid == run_id))
    if not session and run_id.isdigit():
        session = db.get(SimulationSession, int(run_id))
    if not session:
        st = engine.status(db)
        return {
            "session_id": run_id,
            "scenario": st.get("scenario", "normal"),
            "status": st.get("status", "idle"),
            "tick_count": st.get("events_processed", 0),
            "speed_multiplier": st.get("speed_multiplier", 1.0),
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "synthetic_only": True,
        }
    return {
        "session_id": session.session_uid,
        "scenario": session.scenario,
        "status": session.status,
        "tick_count": session.events_processed,
        "detections_created": session.detections_created,
        "incidents_created": session.incidents_created,
        "seed": session.seed,
        "speed_multiplier": engine._speed_multiplier,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "synthetic_only": True,
    }


@router.get("/status", response_model=SimulationStatusOut)
def status(db: Session = Depends(get_db)):
    return engine.status(db)


@router.get("/scenarios")
def scenarios(db: Session = Depends(get_db)):
    custom_rows = list(db.scalars(select(CustomSimulationScenario).order_by(CustomSimulationScenario.id)).all())
    merged: dict[str, dict] = {
        key: {"key": key, **value, "synthetic_only": True, "custom": False}
        for key, value in SCENARIO_CATALOG.items()
    }
    for row in custom_rows:
        merged[row.key] = {
            "key": row.key,
            "name": row.name,
            "description": row.description,
            "expected_category": row.expected_category,
            "default_target": row.default_target,
            "synthetic_only": True,
            "custom": True,
        }
    return {"scenarios": list(merged.values())}


@router.post("/scenarios", status_code=201)
def create_scenario(
    payload: CustomScenarioRequest,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    key = payload.key.strip().lower().replace(" ", "_")
    if key in SCENARIO_CATALOG or db.scalar(select(CustomSimulationScenario).where(CustomSimulationScenario.key == key)):
        raise HTTPException(status_code=409, detail=f"Scenario '{key}' already exists")
    row = CustomSimulationScenario(
        key=key,
        name=sanitize_text(payload.name, 80, "name"),
        description=payload.description.strip(),
        expected_category=payload.expected_category,
        default_target=payload.default_target,
        created_at=utcnow(),
    )
    db.add(row)
    db.add(AuditLog(actor=actor, action="simulation.scenario_created", target_type="simulation_scenario", target_id=key, outcome="success", details={"name": row.name}))
    db.commit()
    db.refresh(row)
    return {
        "key": row.key,
        "name": row.name,
        "description": row.description,
        "expected_category": row.expected_category,
        "default_target": row.default_target,
        "synthetic_only": True,
        "custom": True,
    }


@router.delete("/scenarios/{key}")
def delete_scenario(
    key: str,
    x_analyst_token: Optional[str] = Header(default=None, alias="X-Analyst-Token"),
    db: Session = Depends(get_db),
):
    actor = verify_analyst_token(x_analyst_token)
    if key in SCENARIO_CATALOG:
        raise HTTPException(status_code=409, detail="Built-in scenarios cannot be deleted")
    row = db.scalar(select(CustomSimulationScenario).where(CustomSimulationScenario.key == key))
    if not row:
        raise HTTPException(status_code=404, detail="Scenario not found")
    db.delete(row)
    db.add(AuditLog(actor=actor, action="simulation.scenario_deleted", target_type="simulation_scenario", target_id=key, outcome="success", details={}))
    db.commit()
    return {"deleted": True, "key": key}
