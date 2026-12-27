# NEXUS SENTINEL — Phase 5 Test Results & Performance

## Performance Profile (Isolated In-Memory SQLite, `tracemalloc` Python Heap)
- **Bulk IOC ingestion (200 IPv4s, per-item savepoint + audit)**: `1059.22 ms` (`~188 IOCs/sec`)
- **Normalized IOC lookup (mean over 50 lookups)**: `0.654 ms`
- **Observable correlation**: `16.776 ms`
- **Incident creation from correlation**: `17.863 ms`
- **Response request + simulated approval/execution**: `30.425 ms`
- **Peak `tracemalloc` Python-tracked allocation**: `3448.7 KB` (`~3.37 MB`, not total process RSS)

## Test Coverage (`backend/tests/test_phase5_complete.py`)
1. `test_51_ioc_normalization_deduplication_and_bulk_ingest`: IPv4, IPv6, Domain, URL, MD5, SHA-1, SHA-256 normalization, invalid IOC rejection, deduplication, provenance merging, and isolated bulk ingestion.
2. `test_52_and_53_enrichment_and_correlation_with_expired_and_no_match`: Local mock enrichment (`is_simulated=True`), freshness evaluation, `simulated_intelligence` match, correlation deduplication, expired IOC `contextual_association`, and `no_match`.
3. `test_54_to_58_incident_assessment_response_rollback_audit_and_e2e`: End-to-end Phase 5 pipeline, lifecycle transition validation, assignment, notes, deterministic assessment, response idempotency, approval, duplicate-approval block, simulated rollback, simulated failure, rejection, incident closure, effectiveness metrics, exportable report, and append-only audit guard.
4. `test_phase5_api_endpoints_auth_and_migration_roundtrip`: Isolated SQLite Alembic `0006` upgrade/downgrade roundtrip (`a3c9e12b4f10` <-> `f7a9c31e5d20`) and `/api/v1/threat-intel/*` API auth + endpoint checks.

## End-to-End Pipeline Performance (Isolated In-Memory SQLite, 50 Events)
- **Phase 4 Candidate Initialization (`NodeTypeConditioned-Mahalanobis` + `PlattCalibrator` + `EmpiricalRiskBandMapper`)**: `10287.64 ms` (one-time per-process lazy initialization)
- **50-Event End-to-End Pipeline Run (`features` -> ML -> correlation -> incident -> assessment -> audit)**: `1310.61 ms` (`26.21 ms/event`, `~38.15 events/sec`)
- **Peak `tracemalloc` Python-tracked allocation**: `7247.1 KB` (`~7.08 MB`, not total process RSS)

## Integration Coverage (`backend/tests/test_phase5_integration.py`)
1. `test_phase5_ml_adapter_candidate_and_fallback`: Verifies `NodeTypeConditioned-Mahalanobis` + `PlattCalibrator` + `EmpiricalRiskBandMapper` + `MahalanobisExplainer` integration, missing/non-finite feature handling, malformed timestamp handling, forced fallback, and runtime exception fallback to `IsolationForest-SyntheticBaseline`.
2. `test_phase5_end_to_end_pipeline_and_http_api`: Verifies end-to-end `Phase5Pipeline` execution, incident/assessment deduplication without duplicate ML evidence, no-match telemetry, nonexistent `node_id` warning, `/ml/status` and `/pipeline/process` auth + validation (`403`/`422`/`200`), simulated response approve/rollback, and `pipeline_run_count` / `correlations_by_match_type` effectiveness metrics.
3. `test_phase517_provenance_conditioning_and_missing_feature_transparency`: Verifies supported node-type conditioning vs. unsupported/missing node-type global fallback, missing timestamp handling, model fallback vs. conditioning fallback distinction, calibration/risk-band provenance, missing-feature substitution transparency across `Phase5MLAssessment`/incident evidence/assessment, and `/ml/status` provenance.

## Improvement & Hardening Coverage (`backend/tests/test_phase5_improvements.py`)
1. `test_51a_all_get_endpoints_require_analyst_auth_and_fail_closed`: Verifies all Phase 5 GET endpoints enforce analyst token auth (`503` unconfigured in production, `403` missing/invalid, `200`/`404` valid).
2. `test_51b_expired_ioc_precedence_and_source_variants`: Verifies expired/revoked IOC precedence and source reliability handling.
3. `test_51c_51d_51e_51f_concurrency_sanitization_bulk_metrics_and_http_lifecycle`: Verifies sanitization, bulk metrics, and HTTP response approve/rollback lifecycle.
4. `test_59_correlation_node_isolation_key_bounds_and_race_recovery`: Verifies node-isolated correlation keys, 256-char key bounds, and concurrent correlation recovery.
5. `test_59_ioc_source_incident_and_response_conflict_recovery_and_unrelated_errors`: Verifies savepoint conflict recovery for sources, IOCs, incidents, and response requests.
6. `test_510_bound_dedupe_key_shared_helper`: Verifies `bound_dedupe_key()` short-key preservation, deterministic SHA-256 truncation, and `max_len >= 66` validation.
7. `test_510_service_level_unrelated_integrity_errors_propagate`: Verifies with `PRAGMA foreign_keys=ON` that `get_or_create_source()`, `ingest_ioc()`, `correlate()`, `create_incident()`, and `request_action()` propagate genuine unrelated `IntegrityError`s while keeping the outer session usable.
8. `test_510_response_concurrency_and_transaction_safety`: Verifies atomic transitions for `approve_and_execute()`, `reject_action()`, and `rollback_action()` (approve->reject `409`, reject->approve `409`, duplicate rollback `409`, invalid/missing `404`/`409`, zero extra timeline/audit events, `NetworkNode.status` consistency, and deterministic stale-read race simulation; distinct from true parallel PostgreSQL row-lock contention).
