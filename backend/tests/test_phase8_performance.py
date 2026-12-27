"""Phase 8.4 / P8-01: Separated cold-start, warm-up, steady-state, and memory benchmark."""

from __future__ import annotations

import math
import time
import tracemalloc

from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.models.sentinel import TelemetryEvent
from app.services.phase8_evaluation import summarize_latencies
from app.services.phase8_integration.orchestrator import CampaignIntegrationService
from app.services.seed import ensure_seeded
from app.services.telemetry import generate_phase3_campaign
from app.telemetry_engine.campaigns import CampaignConfig
from app.threat_intelligence.ml_adapter import Phase5MLAdapter
from app.threat_intelligence.pipeline import Phase5Pipeline


def _make_db():
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(eng, "connect")
    def _fk(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    import app.models.sentinel  # noqa: F401
    import app.threat_intelligence.models  # noqa: F401
    import app.services.phase8_integration.models  # noqa: F401

    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    with Sess() as db:
        ensure_seeded(db)
    return eng, Sess


def test_phase84_integrated_campaign_latency_and_memory_profile() -> None:
    eng, Sess = _make_db()
    try:
        with Sess() as db:
            # Generate 45+ persisted campaign events across deterministic seeds (3 warm-up + >=30 steady-state + memory pass).
            all_events: list[TelemetryEvent] = []
            for seed in (8401, 8402, 8403, 8404, 8405):
                camp = generate_phase3_campaign(
                    db, CampaignConfig(scenario_id="credential_campaign", seed=seed, max_events=12)
                )
                evs = list(
                    db.scalars(
                        select(TelemetryEvent)
                        .where(TelemetryEvent.campaign_uid == camp["campaign_uid"])
                        .order_by(TelemetryEvent.id.asc())
                    ).all()
                )
                all_events.extend(evs)
            db.commit()
            assert len(all_events) >= 44

            cold_event = all_events[0]
            warmup_events = all_events[1:4]
            steady_events = all_events[4:39]  # 35 steady-state samples (>= 30)
            memory_events = all_events[39:44]

            # 1. Cold-start measurement (tracemalloc OFF)
            t_init_start = time.perf_counter()
            fresh_adapter = Phase5MLAdapter()
            fresh_adapter.status()  # triggers lazy training/calibration fit on DS-P44-DEV-4600
            cold_start_init_ms = round((time.perf_counter() - t_init_start) * 1000.0, 3)

            svc = CampaignIntegrationService(pipeline=Phase5Pipeline(ml_adapter=fresh_adapter))
            t_first_start = time.perf_counter()
            first_out = svc.process_event(db, cold_event.id, processing_scope="perf-cold")
            db.commit()
            cold_start_event_ms = round((time.perf_counter() - t_first_start) * 1000.0, 3)
            assert first_out.status == "COMPLETED"

            # 2. Warm-up (excluded from steady-state distribution)
            for ev in warmup_events:
                w_out = svc.process_event(db, ev.id, processing_scope="perf-warmup")
                assert w_out.status == "COMPLETED"
            db.commit()

            # 3. Steady-state measurement (n=35 >= 30, tracemalloc OFF)
            steady_latencies: list[float] = []
            t_steady_start = time.perf_counter()
            for ev in steady_events:
                out = svc.process_event(db, ev.id, processing_scope="perf-steady")
                assert out.status == "COMPLETED"
                assert out.duration_ms is not None
                steady_latencies.append(float(out.duration_ms))
            db.commit()
            steady_wall_s = max(1e-6, time.perf_counter() - t_steady_start)
            throughput_eps = round(len(steady_latencies) / steady_wall_s, 2)

            summary = summarize_latencies(steady_latencies)

            # 4. Separate tracemalloc memory pass (does not distort steady-state latency)
            tracemalloc.start()
            for ev in memory_events:
                m_out = svc.process_event(db, ev.id, processing_scope="perf-mem")
                assert m_out.status == "COMPLETED"
            db.commit()
            current_bytes, peak_bytes = tracemalloc.get_traced_memory()
            tracemalloc.stop()

        print(
            "PHASE8_PERF_SEPARATED: "
            f"cold_init_ms={cold_start_init_ms} cold_event_ms={cold_start_event_ms} "
            f"warmup_n={len(warmup_events)} steady_n={summary['count']} "
            f"min_ms={summary['min_ms']} p50_ms={summary['p50_ms']} "
            f"p95_ms={summary['p95_ms']} p99_ms={summary['p99_ms']} max_ms={summary['max_ms']} "
            f"mean_ms={summary['mean_ms']} stdev_ms={summary['stdev_ms']} "
            f"throughput_eps={throughput_eps} peak_mib={round(peak_bytes / (1024 * 1024), 2)} tracemalloc_during_timing=False"
        )

        assert cold_start_init_ms > 0.0
        assert cold_start_event_ms > 0.0
        assert summary["count"] == 35
        assert summary["count"] >= 30
        for key in ("min_ms", "p50_ms", "p95_ms", "p99_ms", "max_ms", "mean_ms", "stdev_ms"):
            val = summary[key]
            assert val is not None and math.isfinite(val) and val >= 0.0
        assert summary["min_ms"] <= summary["p50_ms"] <= summary["p95_ms"] <= summary["p99_ms"] <= summary["max_ms"]
        assert current_bytes >= 0
        assert peak_bytes < 512 * 1024 * 1024
    finally:
        eng.dispose()
