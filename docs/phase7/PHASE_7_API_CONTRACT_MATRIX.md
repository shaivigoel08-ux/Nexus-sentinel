# NEXUS SENTINEL — Phase 7 API Contract Matrix

Verified against `app.openapi()` and backend Pydantic schemas in `backend/tests/test_phase7_contracts_and_integration.py`.

| Route | Method | Auth | Verified Schema / Contract | Status |
|---|---|---|---|---|
| `/health` | `GET` | Public | `status`, `database`, `ml_model`, `simulation_status`, `synthetic_environment` | Tested & Passed |
| `/api/v1/network/topology` | `GET` | Public | 128 `nodes`, `connections`, `generated_at` | Tested & Passed |
| `/api/v1/network/policies` | `GET` | Public | `source_zone_code`, `target_zone_code`, string `min_trust_level` | Tested & Passed |
| `/api/v1/network/segmentation/violations` | `GET` | Public | `NetworkConnectionOut` (`id`, `allowed_protocols`, `allowed_ports`) | Tested & Passed |
| `/api/v1/network/reachability` | `GET` | Public | `source_code`, `destination_code`, `paths[].node_codes`, `paths[].hop_count` | Tested & Passed |
| `/api/v1/telemetry/generate` | `POST` | Public | `count`, `scenario`, `seed` -> `generated` | Tested & Passed |
| `/api/v1/threat-intel/indicators` | `GET`/`POST` | `X-Analyst-Token` | 7 IOC types, normalization, deduplication | Tested & Passed |
| `/api/v1/threat-intel/indicators/{uid}/enrich` | `POST` | `X-Analyst-Token` | `LocalMockEnrichmentAdapter` (`is_simulated=True`) | Tested & Passed |
| `/api/v1/threat-intel/ml/status` | `GET` | `X-Analyst-Token` | `NodeTypeConditioned-Mahalanobis`, `DS-P44-DEV-4600`, fallback flags | Tested & Passed |
| `/api/v1/threat-intel/pipeline/process` | `POST` | `X-Analyst-Token` | ML assessment, correlation, incident creation, deterministic assessment | Tested & Passed |
| `/api/v1/threat-intel/incidents/{uid}/transition` | `POST` | `X-Analyst-Token` | Validated `NEW -> ... -> CLOSED` transitions | Tested & Passed |
| `/api/v1/threat-intel/response/request\|approve\|reject\|rollback` | `POST` | `X-Analyst-Token` | `simulated=True`, `idempotency_key`, atomic `_claim_execution_transition` | Tested & Passed |
| `/api/v1/threat-intel/audit` | `GET` | `X-Analyst-Token` | Paginated `Phase5AuditEvent` trail | Tested & Passed |
