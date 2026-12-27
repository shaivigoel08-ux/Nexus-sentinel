"""Phase 7.5 & 7.6: Performance benchmarking, fault injection, and ML/telemetry reproducibility."""

from __future__ import annotations

import statistics
import time
import tracemalloc
from datetime import datetime, timezone

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.ml.phase4_3_research import _load_twin_context
from app.models.sentinel import NetworkNode
from app.telemetry_engine.datasets import DatasetConfig, generate_dataset
from app.telemetry_engine.ground_truth import verify_no_ml_leakage
from app.threat_intelligence.ml_adapter import Phase5MLAdapter
from app.threat_intelligence.pipeline import Phase5Pipeline
from app.threat_intelligence.repositories import ThreatIntelRepository
from app.threat_intelligence.schemas import IOCIn
from app.twin.generator import seed_enterprise_twin


def test_phase76_telemetry_dataset_seed_reproducibility_and_no_leakage() -> None:
    _nodes, index, _conns, _meta = _load_twin_context()

    cfg = DatasetConfig(
        name="phase7-repro",
        dataset_uid="DS-P7-REPRO-1",
        seed=1337,
        start_utc=datetime(2026, 2, 2, 8, 0, tzinfo=timezone.utc),
        end_utc=datetime(2026, 2, 2, 10, 0, tzinfo=timezone.utc),
        normal_count=40,
    )
    run1 = generate_dataset(index, cfg)
    run2 = generate_dataset(index, cfg)

    assert len(run1.records) == len(run2.records)
    assert [r.observable.event_uid for r in run1.records] == [r.observable.event_uid for r in run2.records]
    assert [r.ground_truth.synthetic_label for r in run1.records] == [
        r.ground_truth.synthetic_label for r in run2.records
    ]
    assert run1.manifest.dataset_uid == run2.manifest.dataset_uid
    verify_no_ml_leakage(run1.records)


def test_phase76_ml_adapter_determinism_and_fault_fallback(monkeypatch) -> None:
    adapter = Phase5MLAdapter(seed=4600)
    feats = {
        "traffic_bytes": 520000.0,
        "connection_frequency": 95.0,
        "failed_connections": 20.0,
        "auth_failures": 8.0,
        "cpu_utilization": 82.0,
        "memory_utilization": 76.0,
        "packet_loss_pct": 4.5,
        "bytes_out_ratio": 0.88,
    }
    r1 = adapter.evaluate_observable(feats, node_type="endpoint", timestamp_utc="2026-02-02T03:00:00Z")
    r2 = adapter.evaluate_observable(feats, node_type="endpoint", timestamp_utc="2026-02-02T03:00:00Z")

    assert r1.anomaly_score == r2.anomaly_score
    assert r1.calibrated_probability == r2.calibrated_probability
    assert r1.risk_band == r2.risk_band
    assert r1.explanation["signed_contributions"] == r2.explanation["signed_contributions"]

    # Fault injection: Phase 4 runtime failure falls back safely without fabricating calibration
    monkeypatch.setattr(adapter._detector, "evaluate_with_context", lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("injected")))
    fb = adapter.evaluate_observable(feats, node_type="endpoint")
    assert fb.is_fallback is True
    assert fb.calibrated_probability is None
    assert fb.risk_band == "UNKNOWN"
    assert fb.adapter_bundle_version is None
    assert fb.training_seed is None


def test_phase75_pipeline_latency_and_memory_profile() -> None:
    eng = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    try:
        adapter = Phase5MLAdapter(seed=4600)
        adapter.status()  # warm one-time initialization before per-event latency benchmark
        pipe = Phase5Pipeline(ml_adapter=adapter)
        repo = ThreatIntelRepository()

        with Sess() as db:
            seed_enterprise_twin(db, seed=42)
            repo.get_or_create_source(db, name="p7-perf-feed", provider_type="internal", reliability_score=0.9)
            for i in range(25):
                repo.ingest_ioc(
                    db,
                    IOCIn(ioc_type="ipv4", value=f"198.51.100.{i+1}", source_name="p7-perf-feed", severity="HIGH"),
                )
            node = db.scalar(select(NetworkNode))
            assert node is not None
            db.commit()

            feats = {
                "traffic_bytes": 750000.0,
                "connection_frequency": 130.0,
                "failed_connections": 25.0,
                "auth_failures": 12.0,
                "cpu_utilization": 88.0,
                "memory_utilization": 81.0,
                "packet_loss_pct": 8.0,
                "bytes_out_ratio": 0.91,
            }

            tracemalloc.start()
            latencies_ms: list[float] = []
            for i in range(25):
                t0 = time.perf_counter()
                out = pipe.process_observable_event(
                    db,
                    features=feats,
                    node_id=node.id,
                    timestamp_utc="2026-02-02T03:00:00Z",
                    destination_ip=f"198.51.100.{i+1}",
                )
                latencies_ms.append((time.perf_counter() - t0) * 1000.0)
                assert out["status"] == "completed"
            db.commit()
            _, peak_bytes = tracemalloc.get_traced_memory()
            tracemalloc.stop()

            mean_ms = statistics.mean(latencies_ms)
            p95_ms = sorted(latencies_ms)[int(0.95 * (len(latencies_ms) - 1))]
            assert mean_ms < 500.0
            assert p95_ms < 1000.0
            assert peak_bytes < 50 * 1024 * 1024
    finally:
        eng.dispose()
