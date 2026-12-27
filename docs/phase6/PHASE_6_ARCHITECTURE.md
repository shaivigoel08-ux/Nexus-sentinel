# NEXUS SENTINEL — Phase 6 Frontend Architecture

## 1. Framework & Runtime
- **Next.js `15.5.31`** (App Router, `frontend/src/app/`), **React `19.1.1`**, **TypeScript `5.8.3`** (`strict: true`), **Tailwind CSS `3.4.17`**.

## 2. Core Layers
- **Configuration & Transport** (`src/services/config.ts`, `src/services/api.ts`, `src/services/ws.ts`):
  - `resolveApiConfig()` / `resolveWsConfig()` validate environment URLs (`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`).
  - `apiGet`, `apiPost`, `apiPatch` enforce a 15s `AbortController` timeout, parse FastAPI/Pydantic errors cleanly, and attach `X-Analyst-Token` via `analystTokenHeader()`.
- **Session & Live State** (`src/contexts/SentinelContext.tsx`, `src/hooks/useApi.ts`):
  - Holds `analystToken` and `analystActor` strictly in React memory (never persisted to `localStorage`/`sessionStorage`).
  - Manages WebSocket live events (`sentinelSocket`), simulation status, global `refreshToken`, auth modal state, and toast notifications.
  - `useApi<T>()` provides abortable `GET` fetching with `errorStatus` (`401`/`403`/`503` detection).
- **Application Shell & Design System** (`src/components/AppShell.tsx`, `src/components/ui.tsx`):
  - Persistent sidebar + mobile drawer, top bar with breadcrumbs, Analyst Auth trigger, WebSocket status chip, simulation badge, and toast container.
- **Operational Modules**:
  - `/` (`CommandCenterPage`): Security Operations Dashboard (Phase 1/2 overview + Phase 5 operational posture).
  - `/network` (`NetworkPage` + `TopologyGraph.tsx`): Digital Twin Visualization Centre (Cytoscape graph with zoom/fit/reset, segment/type/health/search filters, node intelligence drawer, Phase 2B segmentation violations, policies, and reachability trace).
  - `/threat-intel` (`ThreatIntelPage`): Threat Intelligence Centre (7 IOC types, ingestion, provenance, status updates, `LocalMockEnrichmentAdapter` `SIMULATED` history, observable correlation).
  - `/incidents` (`IncidentsPage`): Incident Management Centre (Phase 5 strict lifecycle `NEW` → `CLOSED`, notes, assignment, deterministic assessment, JSON report export, plus Phase 1 legacy queue tab).
  - `/ml-explainability` (`MLExplainabilityPage`): ML Explainability Centre (`/ml/status` provenance, `/pipeline/process` evaluation, model vs. conditioning fallback distinction, Platt calibration & risk-band transparency, `MahalanobisExplainer` attribution).
  - `/response` (`DefensiveResponsePage`): Defensive Response Centre (simulated-only banner, 6-action catalogue, approve/reject/rollback with `ConfirmDialog`, and `/audit` trail).
  - Preserved Phase 1–3 routes: `/telemetry`, `/detection`, `/simulation`, `/analytics`, `/intelligence`.
