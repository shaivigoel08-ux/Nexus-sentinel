# NEXUS SENTINEL — PHASE 8 PERFORMANCE AND RELIABILITY

## 1. P8-01 Benchmark Methodology (Corrected)
- **Workload**: `44` deterministic `credential_campaign` events (seeds `8401`–`8405`) on in-memory SQLite (`StaticPool`), separated into cold-start, warm-up (`3` events, excluded), steady-state (`35` events, `tracemalloc` disabled), and a separate `tracemalloc` memory pass (`5` events).
- **Percentile Method**: Linear interpolation (`rank = (pct / 100) * (n - 1)` in `summarize_latencies()`).
- **Observed Corrected Results (`test_phase84_integrated_campaign_latency_and_memory_profile`, `1 passed`)**:
  - Cold-start init (`Phase5MLAdapter().status()`): `2051.098 ms`; first event: `13.697 ms`
  - Steady-state (`n=35`, `tracemalloc_during_timing=False`): `min=4.122 ms`, `p50=4.19 ms`, `p95=4.255 ms`, `p99=4.532 ms`, `max=4.671 ms`, `mean=4.208 ms`, `stdev=0.088 ms`, `throughput=193.59 events/s`
  - Memory pass (`tracemalloc`): `peak_mib=0.09 MiB`
- **Historical Audit Note**: Initial Phase 8 `n=10` run mixed cold-start (`12,835.802 ms` under `tracemalloc`) into `p95` (`7,073.803 ms`, `total=14,002.102 ms`, `peak=3.2 MiB`); superseded by the separated benchmark above.

## 2. Concurrency, Migration & WebSocket Reliability (`test_phase8_reliability.py`, `3/3` passed)
- **Concurrent Duplicate Processing**: `2` threads synchronized via `threading.Barrier(2, timeout=10.0)` on SQLite WAL; verified `COMPLETED` + `duplicate`/`conflict` without duplicate downstream records. (PostgreSQL concurrency for `p8_integration_records` is inferred from `with_for_update()` + unique constraints, not executed on Neon.)
- **Alembic `0007` Roundtrip**: `upgrade head` (`b7d4f20a8c31`) -> `downgrade a3c9e12b4f10` -> `upgrade head` verified on isolated SQLite.
- **WebSocket `ConnectionManager`**: Verified bounded client tracking, dead-socket eviction, and `close_all(code=1001)`.
