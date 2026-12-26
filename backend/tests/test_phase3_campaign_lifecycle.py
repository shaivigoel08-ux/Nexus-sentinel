"""Regression tests for coherent multi-tick campaign lifecycle in SimulationEngine."""

from __future__ import annotations

import asyncio
from unittest.mock import patch

import pytest
from sqlalchemy import select

from app.models.sentinel import NetworkNode, TelemetryEvent
from app.services.telemetry import persist_campaign_events_slice
from app.simulation.engine import SimulationEngine


def test_campaign_lifecycle_across_ticks_pause_resume_reset_and_new_session(db):
    async def _run():
        eng = SimulationEngine()
        target_code = db.scalar(select(NetworkNode.code).where(NetworkNode.node_type == "database").order_by(NetworkNode.id))

        await eng.start("credential_campaign", target_code, seed=42)
        try:
            # Execute 2 ticks -> campaign should start and progress with same campaign_uid
            await eng._tick("credential_campaign", target_code, 42)
            first_uid = eng._campaign_cursor.campaign.campaign_uid
            idx_after_1 = eng._campaign_cursor.next_index
            assert idx_after_1 == 2

            await eng._tick("credential_campaign", target_code, 42)
            assert eng._campaign_cursor.campaign.campaign_uid == first_uid
            assert eng._campaign_cursor.next_index == 4

            # Pause preserves cursor progress without losing state
            await eng.pause()
            assert eng._campaign_cursor is not None
            assert eng._campaign_cursor.next_index == 4
            assert eng._campaign_cursor.campaign.campaign_uid == first_uid

            # Resume continues from exact previous position
            await eng.resume()
            await eng._tick("credential_campaign", target_code, 42)
            assert eng._campaign_cursor.campaign.campaign_uid == first_uid
            assert eng._campaign_cursor.next_index == 6

            # Run until campaign completes; subsequent ticks must NOT restart reconnaissance
            while not eng._campaign_cursor.completed:
                await eng._tick("credential_campaign", target_code, 42)
            total_events = len(eng._campaign_cursor.campaign.events)
            assert eng._campaign_cursor.completed is True
            await eng._tick("credential_campaign", target_code, 42)
            assert eng._campaign_cursor.next_index == total_events

            # Verify persisted events have stable campaign_uid, stage progression, and zero duplicates
            persisted = list(
                db.scalars(
                    select(TelemetryEvent)
                    .where(TelemetryEvent.campaign_uid == first_uid)
                    .order_by(TelemetryEvent.timestamp.asc())
                ).all()
            )
            assert len(persisted) == total_events
            assert len({e.event_uid for e in persisted}) == total_events
            stages_seen = [e.campaign_stage for e in persisted]
            assert "reconnaissance" in stages_seen
            assert "credential_access" in stages_seen

            # Retrying persist_campaign_events_slice on already-persisted events creates zero duplicates
            dup_res = persist_campaign_events_slice(db, eng._campaign_cursor.campaign.events[:2], start_offset=0)
            assert dup_res["persisted"] == 0

            # Starting a new simulation session must NOT reuse the previous campaign
            await eng.start("credential_campaign", target_code, seed=42)
            await eng._tick("credential_campaign", target_code, 42)
            second_uid = eng._campaign_cursor.campaign.campaign_uid
            assert second_uid != first_uid

            # Reset clears campaign state
            await eng.reset(seed=42)
            assert eng._campaign_cursor is None
        finally:
            await eng.shutdown()

    asyncio.run(_run())


def test_campaign_cursor_does_not_advance_on_db_failure(db):
    async def _run():
        eng = SimulationEngine()
        await eng.start("credential_campaign", None, seed=77)
        try:
            await eng._tick("credential_campaign", None, 77)
            idx_before = eng._campaign_cursor.next_index
            assert idx_before == 2

            with patch("app.simulation.engine.persist_campaign_events_slice", side_effect=RuntimeError("db write failed")):
                with pytest.raises(RuntimeError, match="db write failed"):
                    await eng._tick("credential_campaign", None, 77)

            # Cursor must remain at idx_before after persistence failure
            assert eng._campaign_cursor.next_index == idx_before
        finally:
            await eng.shutdown()

    asyncio.run(_run())


def test_stop_task_awaits_termination_across_start_pause_resume_reset():
    async def _run():
        eng = SimulationEngine()
        termination_events: list[str] = []

        async def _fake_run_loop(s: str, _t: str | None, seed: int):
            try:
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                termination_events.append(f"cancelled:{s}:{seed}")
                raise

        with patch.object(eng, "_run_loop", new=_fake_run_loop):
            await eng.start("credential_campaign", None, seed=1)
            await asyncio.sleep(0)
            first_task = eng._task
            assert first_task is not None and not first_task.done()

            # Starting a replacement loop must cancel and await the old loop first
            await eng.start("credential_campaign", None, seed=2)
            await asyncio.sleep(0)
            assert first_task.done()
            assert "cancelled:credential_campaign:1" in termination_events
            second_task = eng._task
            assert second_task is not None and second_task is not first_task

            # Pause must wait for task termination and clear _task while preserving cursor
            await eng.pause()
            assert second_task.done()
            assert eng._task is None
            assert "cancelled:credential_campaign:2" in termination_events

            # Resume starts a new task cleanly
            await eng.resume()
            await asyncio.sleep(0)
            third_task = eng._task
            assert third_task is not None and not third_task.done()

            # Reset waits for task termination and clears cursor
            await eng.reset(seed=2)
            assert third_task.done()
            assert eng._task is None
            assert eng._campaign_cursor is None
            assert "cancelled:credential_campaign:2" in termination_events

    asyncio.run(_run())
