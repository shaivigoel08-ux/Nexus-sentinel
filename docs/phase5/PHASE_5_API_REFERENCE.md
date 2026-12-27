# NEXUS SENTINEL — Phase 5 API Reference

Base prefix: `/api/v1/threat-intel`

All `/api/v1/threat-intel/*` endpoints (both read `GET` and mutating `POST`/`PATCH`) require the `X-Analyst-Token` header validated via `verify_analyst_token` (fails closed in `production`).

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/sources` | Read | List threat intelligence sources |
| `POST` | `/sources` | Analyst | Create a threat intelligence source |
| `GET` | `/indicators` | Read | Paginated list of IOCs (`ioc_type`, `status`) |
| `GET` | `/indicators/lookup` | Read | Normalized exact IOC lookup |
| `POST` | `/indicators` | Analyst | Ingest and deduplicate single IOC |
| `POST` | `/indicators/bulk` | Analyst | Bounded bulk IOC ingestion (max 500) |
| `PATCH` | `/indicators/{indicator_uid}/status` | Analyst | Update IOC status |
| `POST` | `/indicators/{indicator_uid}/enrich` | Analyst | Run local/mock IOC enrichment |
| `GET` | `/indicators/{indicator_uid}/enrichments` | Read | Retrieve IOC enrichment history |
| `POST` | `/correlate` | Analyst | Correlate observable fields with IOCs |
| `GET` | `/correlations` | Read | Paginated list of correlations |
| `POST` | `/incidents` | Analyst | Create or deduplicate Phase 5 incident |
| `GET` | `/incidents` | Read | Paginated list of Phase 5 incidents |
| `GET` | `/incidents/{incident_uid}` | Read | Retrieve incident detail & timeline |
| `POST` | `/incidents/{incident_uid}/transition` | Analyst | Validate & apply lifecycle transition |
| `POST` | `/incidents/{incident_uid}/assign` | Analyst | Assign incident |
| `POST` | `/incidents/{incident_uid}/notes` | Analyst | Add analyst note |
| `POST` | `/incidents/{incident_uid}/assess` | Analyst | Generate deterministic threat assessment |
| `GET` | `/incidents/{incident_uid}/report` | Read | Export full incident + audit report |
| `GET` | `/response/catalogue` | Read | List simulated response actions |
| `POST` | `/response/request` | Analyst | Queue response action (idempotent) |
| `POST` | `/response/{execution_uid}/approve` | Analyst | Approve & execute simulated response |
| `POST` | `/response/{execution_uid}/reject` | Analyst | Reject pending response |
| `POST` | `/response/{execution_uid}/rollback` | Analyst | Simulate rollback of executed response |
| `GET` | `/response/executions` | Read | Paginated list of response executions |
| `GET` | `/audit` | Read | Paginated Phase 5 audit trail |
| `GET` | `/effectiveness` | Read | Timing, correlation, pipeline & response effectiveness metrics |
| `GET` | `/ml/status` | Read | Active Phase 5 ML candidate, conditioning, calibration provenance & fallback status |
| `POST` | `/pipeline/process` | Analyst | Run end-to-end detection -> ML -> correlation -> incident -> assessment pipeline |
