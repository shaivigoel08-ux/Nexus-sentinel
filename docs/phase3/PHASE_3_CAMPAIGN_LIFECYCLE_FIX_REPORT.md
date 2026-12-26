# NEXUS SENTINEL — Phase 3 Campaign Lifecycle Fix Report

**Branch**: `feat/phase3-synthetic-telemetry`

**Scope**: Fix `SimulationEngine._tick()` multi-tick campaign progression defect without adding database migrations.

---

## 1. Root Cause

Previously, `SimulationEngine._tick()` invoked `generate_phase3_campaign()` on every tick with a per-tick `campaign_uid` (`SIM-{session_uid}-{_tick_counter}`), a per-tick `seed`, and `max_events=4`. As a result, every simulation tick restarted the campaign from `reconnaissance`, failed to preserve stage progression across ticks, and truncated campaigns at 4 events.

---

## 2. Architecture Decision

- Implemented a process-local `_CampaignCursor` on `SimulationEngine` (`backend/app/simulation/engine.py`) paired with an idempotent, atomic slice-persistence helper `persist_campaign_events_slice()` in `backend/app/services/telemetry.py`.
- No database schema change or Alembic migration was required.
- **Process-Local Limitation**: Because `_CampaignCursor` is held in-memory inside the single-worker `SimulationEngine`, in-flight campaign cursor progress does not survive a full OS process restart (which also terminates the in-process `asyncio` task).

---

## 3. Files Changed

- [engine.py](../../backend/app/simulation/engine.py): Added `_CampaignCursor`, `_campaign_run_id`, `_ensure_campaign_cursor()`, and coherent bounded slicing (`CAMPAIGN_EVENTS_PER_TICK = 2`) in `_tick()`, advancing `next_index` only after DB commit succeeds.
- [telemetry.py](../../backend/app/services/telemetry.py): Added `persist_campaign_events_slice()` with deterministic `event_uid` (`{campaign_uid}-{offset:04d}`), duplicate-skip check, atomic `db.commit()` / `db.rollback()`, and post-commit `emit_batch()`.
- [test_phase3_campaign_lifecycle.py](../../backend/tests/test_phase3_campaign_lifecycle.py): Added regression tests for multi-tick progression, pause/resume, reset, new session isolation, campaign completion, duplicate prevention, and DB failure atomicity.

---

## 4. Campaign Lifecycle Behaviour

- **`start`**: Resets `_tick_counter` and `_campaign_cursor`, increments `_campaign_run_id`, so a new session never reuses the previous campaign.
- **`_tick`**: Lazily initializes `_CampaignCursor` once per session (`max_events=100`), persists up to `2` events per tick, advances `next_index` only after commit, and marks `completed=True` when all campaign events have been emitted (subsequent ticks emit only normal background traffic).
- **`pause` / `resume`**: Stops/restarts the `asyncio.Task` while preserving `_campaign_cursor` so `resume` continues from the exact previous `next_index`.
- **`reset`**: Stops the task and clears `_campaign_cursor = None`.

---

## 5. Tests & Exact Results

- **Campaign Lifecycle Suite** (`python -m pytest tests\test_phase3_campaign_lifecycle.py -v --tb=short`): **2 passed, 1 warning in 2.03s**.
- **Full Backend Suite** (`python -m pytest -q --tb=short`): **76 passed, 13 warnings in 32.61s** (exit code `0`).
- **`git diff --check`**: clean (exit code `0`).
