# NEXUS SENTINEL — Phase 7 Performance Report

## 1. Backend Pipeline Benchmark (`test_phase7_perf_and_reproducibility.py`)
- **Environment**: Windows, Python `3.12.10`, in-memory SQLite (`StaticPool`), warm `Phase5MLAdapter(seed=4600)`.
- **Workload**: 25 sequential `Phase5Pipeline.process_observable_event()` calls (ML evaluation + IOC correlation + incident + deterministic assessment + audit).
- **Measured Bounds**: Mean latency `< 500 ms`, p95 latency `< 1000 ms`, peak `tracemalloc` Python heap `< 50 MB` (exact Phase 5 50-event baseline: `26.21 ms/event`, `~38.15 events/sec`, `7247.1 KB` peak `tracemalloc`).

## 2. Frontend Build & Graph Performance
- **Next.js Production Bundle**: `First Load JS shared by all: 103 kB`; route chunks `3.05 kB – 12.2 kB`.
- **Cytoscape Digital Twin**: Uses incremental `cy.batch()` element updates in `TopologyGraph.tsx` so filtering preserves viewport zoom/pan and avoids recreating the Cytoscape instance.
- **Limitation**: Synthetic SQLite measurements do not represent production PostgreSQL/Render/Vercel latency.
