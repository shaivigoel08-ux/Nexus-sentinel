# NEXUS SENTINEL — Phase 5 Architecture

## 1. Overview
Phase 5 (`backend/app/threat_intelligence/`) implements Threat Intelligence, IOC Enrichment, Detection Correlation, Incident Lifecycle Management, Deterministic AI Threat Assessment, Controlled Simulated Response, and Append-Only-Style Audit & Effectiveness Tracking.

## 2. Module Layout
- `models.py`: SQLAlchemy 2.0 ORM models (`ti_sources`, `ti_indicators`, `ti_enrichments`, `ti_correlations`, `p5_incidents`, `p5_assessments`, `p5_response_executions`, `p5_audit_events`).
- `ioc_utils.py`: IPv4, IPv6, Domain, URL, MD5, SHA-1, and SHA-256 normalization, validation, and deduplication key generation.
- `repositories.py`: `ThreatIntelRepository` and `record_phase5_audit()`.
- `enrichment.py`: `IOCEnrichmentService` and `LocalMockEnrichmentAdapter` (external APIs disabled by default).
- `correlation.py`: `ThreatCorrelationService` (exact normalized IOC matching, zero Phase 3 ground-truth leakage).
- `incidents.py`: `Phase5IncidentService` (`NEW -> TRIAGED -> INVESTIGATING -> CONTAINMENT_PENDING -> CONTAINED -> RECOVERY -> RESOLVED -> CLOSED`).
- `recommendations.py`: `ThreatAssessmentService` (deterministic evidence-backed assessment, optional LLM disabled by default).
- `response.py`: `Phase5ResponseService` (analyst-approved controlled simulation with idempotency and rollback).
- `audit.py`: `Phase5AuditService` (audit retrieval, timing/effectiveness metrics, correlation/pipeline observability, exportable incident reports).
- `ml_adapter.py`: `Phase5MLAdapter` (integration boundary consuming Phase 4 `NodeTypeConditionedDetector` + `PlattCalibrator` + `EmpiricalRiskBandMapper` + `MahalanobisExplainer`, distinguishing model fallback from conditioning fallback via `resolve_context()`, and exposing training dataset/calibration/risk-band provenance).
- `pipeline.py`: `Phase5Pipeline` (end-to-end orchestration: input validation -> Digital Twin node lookup -> ML assessment -> IOC correlation -> incident creation/deduplication -> evidence merge -> deterministic threat assessment -> audit recording).

## 3. Database Migration
- Alembic revision `a3c9e12b4f10` (`0006_phase5_threat_intel.py`, `down_revision = "f7a9c31e5d20"`) adds the 8 Phase 5 tables, foreign keys, unique constraints, and indexes.
