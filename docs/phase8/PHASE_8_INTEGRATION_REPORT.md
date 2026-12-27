# NEXUS SENTINEL — PHASE 8 INTEGRATION REPORT

## 1. Architecture
`backend/app/services/phase8_integration/` bridges persisted Phase 3 `TelemetryEvent` rows into the existing `Phase5Pipeline.process_observable_event()` without modifying frozen Phase 1–5 domain services:
- `models.py`: `Phase8IntegrationRecord` (`p8_integration_records`, Alembic `0007_phase8_integration_records.py`, revision `b7d4f20a8c31` on parent `a3c9e12b4f10`).
- `mapper.py`: `TelemetryMappingService` extracts strictly the `8` `FEATURE_NAMES`, validates finite non-negative values, enforces `assert_no_ground_truth_leakage()` and `FORBIDDEN_INFERENCE_FIELDS`, and maps `NetworkNode.synthetic_ip` and provenance metadata separately.
- `orchestrator.py`: `CampaignIntegrationService` implements `PENDING`/`PROCESSING`/`COMPLETED`/`FAILED`/`RETRYABLE_FAILURE`/`DUPLICATE` lifecycle with savepoint-protected `idempotency_key` (`{scope}:{telemetry_event_id}`) claims, explicit caller-owned outer transaction boundaries, strict non-retryable (`ValueError`/`TypeError`/`AttributeError`/`KeyError`/`LookupError`/unexpected internal -> `FAILED`) vs transient retryable (`OperationalError`/`TimeoutError`/`ConnectionError`/`OSError`/`RetryableIntegrationError` -> `RETRYABLE_FAILURE`) classification, lease-protected stale `PROCESSING` recovery (`DEFAULT_PROCESSING_LEASE_SECONDS = 300.0`), and deterministic `offset`/`limit` (`<= 200`) pagination in `process_campaign()`.
- `api/v1/phase8.py`: Authenticated endpoints (`/api/v1/phase8/events/{event_id}/process`, `/campaigns/{campaign_uid}/process`, `/campaigns/{campaign_uid}/status`, `/records`, `/records/{processing_uid}/retry`).

## 2. Verification (`test_phase8_integration.py` + `test_phase8_audit_corrections.py`)
- `test_phase8_integration.py` (`4/4` passed) and `test_phase8_audit_corrections.py` (`3/3` passed): ground-truth isolation, exception classification, active lease protection, concurrent stale `PROCESSING` recovery, `offset`/`limit` pagination (`<200`, `=200`, `>200`, overlapping pages, partial failures), and HTTP `403`/`422`/`200` endpoint flows.
