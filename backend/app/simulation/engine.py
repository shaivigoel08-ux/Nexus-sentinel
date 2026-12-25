"""Controllable synthetic simulation engine (start / pause / resume / reset)."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.database.session import SessionLocal
from app.models.sentinel import NetworkConnection, NetworkNode, SecurityIncident, SimulationSession
from app.services.detection import audit, emit
from app.services.seed import ensure_seeded, reset_and_reseed
from app.services.telemetry import generate_telemetry_batch, prune_old_records
from app.simulation.scenarios import get_scenario

logger = logging.getLogger("nexus.simulation")


class SimulationEngine:
    def __init__(self) -> None:
        self._task: asyncio.Task | None = None
        self._lock = asyncio.Lock()
        self._tick_counter: int = 0

    @staticmethod
    def _current(db: Session) -> SimulationSession:
        session = db.scalar(
            select(SimulationSession).order_by(SimulationSession.id.desc())
        )
        if not session:
            ensure_seeded(db)
            session = db.scalar(select(SimulationSession).order_by(SimulationSession.id.desc()))
        return session

    def status(self, db: Session) -> dict[str, Any]:
        session = self._current(db)
        active_incidents = db.scalar(
            select(func.count(SecurityIncident.id)).where(
                SecurityIncident.status.in_(("open", "investigating", "contained"))
            )
        ) or 0
        isolated_nodes = db.scalar(
            select(func.count(NetworkNode.id)).where(NetworkNode.status == "isolated")
        ) or 0
        return {
            "id": session.id,
            "session_uid": session.session_uid,
            "name": session.name,
            "status": session.status,
            "scenario": session.scenario,
            "target_node_code": session.target_node_code,
            "seed": session.seed,
            "started_at": session.started_at,
            "paused_at": session.paused_at,
            "ended_at": session.ended_at,
            "events_processed": session.events_processed,
            "detections_created": session.detections_created,
            "incidents_created": session.incidents_created,
            "tick_seconds": settings.simulation_tick_seconds,
            "active_incidents": int(active_incidents),
            "isolated_nodes": int(isolated_nodes),
            "synthetic_environment": True,
        }

    async def start(self, scenario: str, target_node_code: str | None, seed: int) -> dict[str, Any]:
        async with self._lock:
            self._stop_task()
            with SessionLocal() as db:
                session = self._current(db)
                scenario_info = get_scenario(scenario)
                target = target_node_code or scenario_info["default_target"]
                exists = db.scalar(select(NetworkNode).where(NetworkNode.code == target))
                if not exists:
                    target = db.scalar(select(NetworkNode.code).order_by(NetworkNode.id)) or None
                session.status = "running"
                session.scenario = scenario
                session.target_node_code = target
                session.seed = seed
                session.started_at = datetime.now(timezone.utc)
                session.paused_at = None
                session.ended_at = None
                db.commit()
                audit(db, "simulation", "simulation.start", "simulation_session", session.session_uid, details={"scenario": scenario, "target": target})
                status_payload = self.status(db)
            emit("simulation", status_payload, "simulation")
            self._task = asyncio.create_task(self._run_loop(scenario, target, seed))
            return status_payload

    async def pause(self) -> dict[str, Any]:
        async with self._lock:
            self._stop_task()
            with SessionLocal() as db:
                session = self._current(db)
                if session.status == "running":
                    session.status = "paused"
                    session.paused_at = datetime.now(timezone.utc)
                    db.commit()
                    audit(db, "simulation", "simulation.pause", "simulation_session", session.session_uid)
                payload = self.status(db)
            emit("simulation", payload, "simulation")
            return payload

    async def resume(self) -> dict[str, Any]:
        async with self._lock:
            with SessionLocal() as db:
                session = self._current(db)
                if session.status not in ("paused", "idle"):
                    return self.status(db)
                scenario = session.scenario
                target = session.target_node_code
                seed = session.seed
                session.status = "running"
                session.paused_at = None
                db.commit()
                audit(db, "simulation", "simulation.resume", "simulation_session", session.session_uid)
                payload = self.status(db)
            emit("simulation", payload, "simulation")
            self._stop_task()
            self._task = asyncio.create_task(self._run_loop(scenario, target, seed))
            return payload

    async def reset(self, seed: int = 42) -> dict[str, Any]:
        async with self._lock:
            self._stop_task()
            self._tick_counter = 0
            with SessionLocal() as db:
                reset_and_reseed(db, seed=seed)
                session = self._current(db)
                session.seed = seed
                session.status = "idle"
                session.started_at = None
                session.paused_at = None
                session.ended_at = None
                session.events_processed = 0
                session.detections_created = 0
                session.incidents_created = 0
                db.commit()
                audit(db, "simulation", "simulation.reset", "simulation_session", session.session_uid, details={"seed": seed})
                payload = self.status(db)
            emit("simulation", payload, "simulation")
            return payload

    def _stop_task(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
        self._task = None

    async def shutdown(self) -> None:
        async with self._lock:
            self._stop_task()

    async def _run_loop(self, scenario: str, target: str | None, seed: int) -> None:
        try:
            while True:
                await asyncio.sleep(settings.simulation_tick_seconds)
                await self._tick(scenario, target, seed)
        except asyncio.CancelledError:
            return
        except Exception:
            logger.exception("Simulation tick failed")
            with SessionLocal() as db:
                session = self._current(db)
                session.status = "paused"
                db.commit()
            emit("simulation", {"status": "paused", "reason": "tick_error"}, "simulation")

    async def _tick(self, scenario: str, target: str | None, seed: int) -> None:
        self._tick_counter += 1
        tick_seed = seed * 1000 + self._tick_counter
        with SessionLocal() as db:
            session = self._current(db)
            if session.status != "running":
                return
            # 3 normal background events + 1 scenario event each tick.
            generate_telemetry_batch(db, count=3, scenario="normal", seed=tick_seed, simulation_session=session)
            if scenario != "normal":
                generate_telemetry_batch(
                    db,
                    count=1,
                    scenario=scenario,
                    target_node_code=target,
                    seed=tick_seed + 7,
                    simulation_session=session,
                )
            if self._tick_counter % max(1, settings.retention_tick_interval) == 0:
                prune_old_records(db, commit=True)
            payload = self.status(db)
        emit("simulation", payload, "simulation")


engine = SimulationEngine()
