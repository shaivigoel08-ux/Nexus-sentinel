# NEXUS SENTINEL — Phase 6 API Integration Matrix

All routes are relative to `NEXT_PUBLIC_API_URL` (default `http://localhost:8000/api/v1`).

| Frontend Page / Component | Backend Endpoint | Method | Auth (`X-Analyst-Token`) | Status |
| --- | --- | --- | --- | --- |
| `SentinelContext` | `/simulation/status` | `GET` | Public | Integrated |
| `CommandCenterPage` (`/`) | `/dashboard/overview` | `GET` | Public | Integrated |
| `CommandCenterPage` (`/`) | `/threat-intel/effectiveness`, `/indicators`, `/ml/status` | `GET` | Required | Integrated |
| `NetworkPage` (`/network`) | `/network/topology`, `/zones`, `/policies`, `/segmentation/violations`, `/reachability`, `/nodes/{id}/intelligence` | `GET` | Public | Integrated (`SegmentationPolicyOut`, `NetworkConnectionOut`, `ReachabilityResult` validated) |
| `ThreatIntelPage` (`/threat-intel`) | `/threat-intel/indicators`, `/sources`, `/correlations`, `/indicators/{uid}/enrichments` | `GET` | Required | Integrated |
| `ThreatIntelPage` (`/threat-intel`) | `/threat-intel/indicators`, `/indicators/{uid}/enrich`, `/correlate` | `POST` | Required | Integrated |
| `ThreatIntelPage` (`/threat-intel`) | `/threat-intel/indicators/{uid}/status` | `PATCH` | Required | Integrated |
| `IncidentsPage` (`/incidents`) | `/threat-intel/incidents`, `/incidents/{uid}`, `/incidents/{uid}/report` | `GET` | Required | Integrated |
| `IncidentsPage` (`/incidents`) | `/threat-intel/incidents/{uid}/transition`, `/assign`, `/notes`, `/assess` | `POST` | Required | Integrated |
| `IncidentsPage` (`/incidents`) | `/incidents`, `/incidents/{id}` | `GET`/`PATCH` | Public | Integrated (Legacy tab) |
| `MLExplainabilityPage` (`/ml-explainability`) | `/threat-intel/ml/status` | `GET` | Required | Integrated |
| `MLExplainabilityPage` (`/ml-explainability`) | `/threat-intel/pipeline/process` | `POST` | Required | Integrated |
| `DefensiveResponsePage` (`/response`) | `/threat-intel/response/executions`, `/catalogue`, `/effectiveness`, `/audit`, `/incidents` | `GET` | Required | Integrated |
| `DefensiveResponsePage` (`/response`) | `/threat-intel/response/request`, `/{uid}/approve`, `/{uid}/reject`, `/{uid}/rollback` | `POST` | Required | Integrated |
| Preserved Pages (`/telemetry`, `/detection`, `/simulation`, `/analytics`, `/intelligence`) | `/telemetry/*`, `/detection/*`, `/simulation/*`, `/analytics/*`, `/intelligence/*`, `/response/*` | `GET`/`POST` | Mixed (token on `/response/*`) | Preserved |
