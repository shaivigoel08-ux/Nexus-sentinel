"""Controllable synthetic simulation engine (start / pause / resume / reset)."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.database.session import SessionLocal
from app.models.sentinel import NetworkConnection, NetworkNode, SecurityIncident, SimulationSession
from app.services.detection import audit, emit
from app.services.seed import ensure_seeded, reset_and_reseed
from app.services.telemetry import generate_telemetry_batch, persist_campaign_events_slice, prune_old_records
from app.simulation.scenarios import get_scenario
from app.telemetry_engine.campaigns import (
    CAMPAIGN_DEFINITIONS,
    CampaignConfig,
    CampaignGenerator,
    GeneratedCampaign,
)
from app.telemetry_engine.normal import TopologyTrafficIndex

logger = logging.getLogger("nexus.simulation")
CAMPAIGN_EVENTS_PER_TICK = 2


@dataclass
class _CampaignCursor:
    """Process-local cursor tracking coherent multi-tick campaign progression for one session."""

    session_uid: str
    campaign: GeneratedCampaign
    next_index: int = 0
    completed: bool = False


class SimulationEngine:
    def __init__(self) -> None:
        self._task: asyncio.Task | None = None
        self._lock = asyncio.Lock()
        self._tick_counter: int = 0
        self._campaign_run_id: int = 0
        self._campaign_cursor: _CampaignCursor | None = None
        self._speed_multiplier: float = 1.0

    @property
    def effective_tick_seconds(self) -> float:
        return max(0.1, round(settings.simulation_tick_seconds / max(0.25, self._speed_multiplier), 3))

    def set_speed(self, multiplier: float) -> float:
        self._speed_multiplier = max(0.25, min(10.0, float(multiplier)))
        return self._speed_multiplier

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
            "speed_multiplier": self._speed_multiplier,
            "effective_tick_seconds": self.effective_tick_seconds,
            "active_incidents": int(active_incidents),
            "isolated_nodes": int(isolated_nodes),
            "synthetic_environment": True,
        }

    async def start(self, scenario: str, target_node_code: str | None, seed: int) -> dict[str, Any]:
        async with self._lock:
            await self._stop_task()
            self._tick_counter = 0
            self._campaign_run_id += 1
            self._campaign_cursor = None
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
            await self._stop_task()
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
            await self._stop_task()
            self._task = asyncio.create_task(self._run_loop(scenario, target, seed))
            return payload

    async def reset(self, seed: int = 42) -> dict[str, Any]:
        async with self._lock:
            await self._stop_task()
            self._tick_counter = 0
            self._campaign_run_id += 1
            self._campaign_cursor = None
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

    async def _stop_task(self) -> None:
        task = self._task
        if task is not None:
            current = asyncio.current_task()
            if not task.done():
                task.cancel()
                if task is not current:
                    try:
                        await task
                    except asyncio.CancelledError:
                        pass
            elif task is not current:
                try:
                    await task
                except asyncio.CancelledError:
                    pass
                except Exception:
                    logger.exception("Previous simulation task ended with an error")
        self._task = None

    async def shutdown(self) -> None:
        async with self._lock:
            await self._stop_task()

    async def replay_session(self, session_id: str | None, seed: int | None = None) -> dict[str, Any]:
        with SessionLocal() as db:
            target_session: SimulationSession | None = None
            if session_id:
                target_session = db.scalar(
                    select(SimulationSession).where(SimulationSession.session_uid == session_id)
                )
                if target_session is None and str(session_id).isdigit():
                    target_session = db.get(SimulationSession, int(session_id))
                if target_session is None:
                    raise LookupError(f"Simulation session '{session_id}' not found")
            else:
                target_session = self._current(db)
            scenario = target_session.scenario
            target_node_code = target_session.target_node_code
            replay_seed = seed if seed is not None else target_session.seed
        return await self.start(scenario, target_node_code, replay_seed)

    async def _run_loop(self, scenario: str, target: str | None, seed: int) -> None:
        try:
            while True:
                await asyncio.sleep(self.effective_tick_seconds)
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

    def _ensure_campaign_cursor(
        self,
        db: Session,
        session: SimulationSession,
        scenario: str,
        target: str | None,
        seed: int,
    ) -> _CampaignCursor:
        if self._campaign_cursor is not None and self._campaign_cursor.session_uid == session.session_uid:
            return self._campaign_cursor

        index = TopologyTrafficIndex.from_db(db)
        connections = list(db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all())
        target_node_id = db.scalar(select(NetworkNode.id).where(NetworkNode.code == target)) if target else None
        gen = CampaignGenerator(index, connections=connections)
        campaign = gen.generate_campaign(
            CampaignConfig(
                scenario_id=scenario,
                campaign_uid=f"SIM-{session.session_uid}-{self._campaign_run_id}-{seed}",
                target_node_id=target_node_id,
                seed=seed,
                max_events=100,
            )
        )
        self._campaign_cursor = _CampaignCursor(
            session_uid=session.session_uid,
            campaign=campaign,
            next_index=0,
            completed=(len(campaign.events) == 0),
        )
        return self._campaign_cursor

    async def _tick(self, scenario: str, target: str | None, seed: int) -> None:
        self._tick_counter += 1
        tick_seed = seed * 1000 + self._tick_counter
        with SessionLocal() as db:
            session = self._current(db)
            if session.status != "running":
                return
            # 3 normal background events + bounded progression for scenario/campaign each tick.
            generate_telemetry_batch(db, count=3, scenario="normal", seed=tick_seed, simulation_session=session)
            if scenario in CAMPAIGN_DEFINITIONS:
                cursor = self._ensure_campaign_cursor(db, session, scenario, target, seed)
                if not cursor.completed and cursor.next_index < len(cursor.campaign.events):
                    batch = cursor.campaign.events[cursor.next_index : cursor.next_index + CAMPAIGN_EVENTS_PER_TICK]
                    persist_campaign_events_slice(
                        db,
                        batch,
                        start_offset=cursor.next_index,
                        simulation_session=session,
                    )
                    # Advance cursor only after DB commit succeeds
                    cursor.next_index += len(batch)
                    if cursor.next_index >= len(cursor.campaign.events):
                        cursor.completed = True
            elif scenario != "normal":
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
