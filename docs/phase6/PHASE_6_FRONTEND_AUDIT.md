# NEXUS SENTINEL — Phase 6 Frontend Architecture Audit

## 1. Existing Architecture
- **Framework**: Next.js `15.5.31` (App Router, `src/app/`), React `19.1.1`, TypeScript `5.8.3` (`strict: true`).
- **Styling**: Tailwind CSS `3.4.17` with custom dark-first palette (`void`, `surface`, `panel`, `elevated`, `border`, `ice`, `cyan-glow`, `emerald-glow`, `amber-glow`, `rose-glow`, `violet-glow`) in [tailwind.config.ts](../../frontend/tailwind.config.ts) and [globals.css](../../frontend/src/styles/globals.css).
- **Visualization & UI Libraries**:
  - `cytoscape` (`^3.30.4`) + `@types/cytoscape` for network topology rendering.
  - `recharts` (`^3.11.3`) for time-series and distribution charts.
  - `lucide-react` (`^0.468.0`) for icons and `framer-motion` (`^12.23.12`) for restrained transitions.
- **State & Networking**:
  - `SentinelContext.tsx` manages WebSocket (`ws.ts`), simulation status polling/updates, and a global `refreshToken`.
  - `api.ts` + `config.ts` provide `apiGet`, `apiPost`, `apiPatch`, `ApiError`, and `analystTokenHeader`.
- **Existing Routes**: `/` (Command Center), `/network`, `/telemetry`, `/detection`, `/incidents`, `/intelligence`, `/simulation`, `/analytics`.
- **Build & Static Checks**: `npm run lint` (`eslint .`), `npm run typecheck` (`tsc --noEmit`), `npm run build` (`next build`). No frontend test runner is currently configured.

## 2. Reusable Components & Assets
- `AppShell.tsx`: Responsive sidebar + top bar + mobile drawer + WebSocket status chip.
- `ui.tsx`: `Panel`, `PageHeader`, `KpiCard`, `Badge`, `LoadingState`, `ErrorState`, `EmptyState`, `formatTime`, `formatNumber`.
- `useApi.ts`: Abortable `GET` hook with `refreshToken` and `refetch()`.
- `TopologyGraph.tsx`: Dynamic-imported Cytoscape graph with hierarchy and force-directed layouts.

## 3. Identified Gaps & Integration Defects
1. **Zero Phase 5 Integration**: None of the `/api/v1/threat-intel/*` endpoints (IOCs, sources, enrichment, correlations, Phase 5 incidents, deterministic assessments, ML `/ml/status`, `/pipeline/process`, simulated response executions, `/audit`, `/effectiveness`) are integrated.
2. **Missing ML Explainability Centre**: `AppShell.tsx` hardcodes `"ML ENGINE: ISOLATION FOREST v1.0.0"` in the sidebar footer, and there is no UI showing `NodeTypeConditioned-Mahalanobis`, `PlattCalibrator`, `EmpiricalRiskBandMapper`, `MahalanobisExplainer`, conditioning fallback vs. model fallback, or missing-feature transparency.
3. **Analyst Auth Limitations**: `apiGet` and `apiPatch` in `api.ts` do not accept custom headers (`X-Analyst-Token`), `safeFetch` has no request timeout, and there is no centralized in-memory analyst token session in `SentinelContext` / `AppShell`.
4. **Incomplete Design System Primitives**: Missing reusable `Modal` / `ConfirmDialog`, `Drawer`, `Toast` notifications, `Pagination`, `Tabs`, and `SearchInput` components.
5. **Digital Twin Gaps**: `TopologyGraph.tsx` lacks programmatic zoom/fit/reset controls, and `/network` does not surface Phase 2B zones, segmentation violations, or reachability analysis.
6. **No Frontend Test Suite**: No Vitest / React Testing Library setup exists for component, page, or workflow validation.

## 4. Implementation Strategy
1. Upgrade `api.ts` (timeout handling, `X-Analyst-Token` support across `apiGet`/`apiPost`/`apiPatch`, `401`/`403`/`503` unauthorized error handling) and `SentinelContext.tsx` (in-memory analyst token state + toast notifications).
2. Expand `ui.tsx` with `ConfirmDialog`, `Modal`, `Drawer`, `Pagination`, `Tabs`, and `ToastContainer`.
3. Enhance `AppShell.tsx` with Analyst Auth controls, breadcrumbs, and live ML engine status badge, while preserving all existing routes (`/telemetry`, `/detection`, `/simulation`, `/analytics`, `/intelligence`).
4. Implement/upgrade all six core operational modules:
   - **Security Operations Dashboard** (`/`) — combining Phase 1/2 overview with Phase 5 threat-intel/incident/response metrics.
   - **Digital Twin Visualization Centre** (`/network`) — Cytoscape zoom/fit/reset controls, zone/type/health/search filtering, and Phase 2B segmentation/reachability inspection.
   - **Threat Intelligence Centre** (`/threat-intel`) — IOC management (all 7 types), ingestion, `LocalMockEnrichmentAdapter` (`SIMULATED`) history, and correlation explorer.
   - **Incident Management Centre** (`/incidents`) — unified Phase 5 incident lifecycle (`NEW` → `CLOSED`), evidence/timeline/notes/assignment/assessment/report export, plus Phase 1 legacy incident view tab.
   - **ML Explainability Centre** (`/ml-explainability`) — `/ml/status` provenance, interactive `/pipeline/process` evaluation & feature attribution (`MahalanobisExplainer`), conditioning vs. model fallback distinction, and risk-band transparency.
   - **Defensive Response Centre** (`/response`) — simulated response catalogue, pending approvals, approve/reject/rollback with confirmation dialogs, and `/audit` trail.
5. Add Vitest + React Testing Library tests and complete all `docs/phase6/` documentation.
