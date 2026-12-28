# NEXUS SENTINEL — PHASE 8 SCENARIO VALIDATION

## 1. Scenario Runner (`backend/app/services/phase8_evaluation.py`)
`Phase8ScenarioRunner` executes deterministic Phase 3 campaigns and normal batches through `CampaignIntegrationService` and evaluates outcomes post-inference.

## 2. Verified Scenario Categories (`test_phase8_scenarios.py`, `3/3` passed)
1. **Normal activity** (`S1-normal`, seed `8101`)
2. **Credential-storm campaign** (`S2-credential-campaign`, `credential_campaign`, seed `8102`)
3. **Exfiltration-surge campaign** (`S3-exfiltration-campaign`, `data_exfiltration_campaign`, seed `8103`)
4. **Lateral-movement campaign** (`S4-lateral-movement`, `lateral_movement_campaign`, seed `8104`)
5. **IOC-positive correlation & incident creation** (`203.0.113.77`)
6. **IOC-negative completion without incident** (`10.99.99.99`)
7. **Repeated event idempotency** (`DUPLICATE` status, no extra incident)
8. **Concurrent duplicate processing** (`test_phase8_reliability.py`, `COMPLETED` + `duplicate`/`conflict`)
9. **Invalid telemetry rejection** (`traffic_bytes=-1.0` -> `FAILED`)
10. **Downstream pipeline failure & recovery** (`ConnectionError` -> `RETRYABLE_FAILURE` -> `retry_record()` -> `COMPLETED`)
11. **Analyst response rejection** (`REJECTED`, subsequent approval blocked with `ResponsePolicyError`)
12. **Analyst response approval** (`SIMULATED_EXECUTED`, `simulated=True`)
13. **Response rollback & audit verification** (`ROLLED_BACK`, `Phase5AuditEvent` trail verified)
