"""Simulation lifecycle API."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.schemas.sentinel import SimulationStartRequest, SimulationStatusOut
from app.simulation.engine import engine
from app.simulation.scenarios import SCENARIO_CATALOG

router = APIRouter(prefix="/simulation", tags=["simulation"])


class SeedRequest(BaseModel):
    seed: int = Field(default=42, ge=0, le=2**31 - 1)


@router.post("/start", response_model=SimulationStatusOut)
async def start(request: SimulationStartRequest):
    return await engine.start(request.scenario, request.target_node_code, request.seed)


@router.post("/pause", response_model=SimulationStatusOut)
async def pause():
    return await engine.pause()


@router.post("/resume", response_model=SimulationStatusOut)
async def resume():
    return await engine.resume()


@router.post("/reset", response_model=SimulationStatusOut)
async def reset(request: SeedRequest | None = None):
    return await engine.reset(seed=request.seed if request else 42)


@router.get("/status", response_model=SimulationStatusOut)
def status(db: Session = Depends(get_db)):
    return engine.status(db)


@router.get("/scenarios")
def scenarios():
    return {
        "scenarios": [
            {"key": key, **value, "synthetic_only": True} for key, value in SCENARIO_CATALOG.items()
        ]
    }
