import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SentinelProvider, useSentinel } from "@/contexts/SentinelContext";
import CommandCenterPage from "@/app/page";
import NetworkPage from "@/app/network/page";
import ThreatIntelPage from "@/app/threat-intel/page";
import IncidentsPage from "@/app/incidents/page";
import MLExplainabilityPage from "@/app/ml-explainability/page";
import DefensiveResponsePage from "@/app/response/page";
import SimulationPage from "@/app/simulation/page";
import AuditLedgerPage from "@/app/audit/page";
import DetectionPage from "@/app/detection/page";
import { IntelligenceConsole } from "@/intelligence/IntelligenceConsole";

function AuthBootstrap({ token = "test-analyst-token" }: { token?: string }) {
  const { setAnalystToken } = useSentinel();
  React.useEffect(() => {
    setAnalystToken(token);
  }, [setAnalystToken, token]);
  return null;
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 6 operational modules & workflows", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    // Mock WebSocket in jsdom
    vi.stubGlobal(
      "WebSocket",
      class {
        onopen: (() => void) | null = null;
        onmessage: ((ev: { data: string }) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: (() => void) | null = null;
        close() {}
      },
    );
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.unstubAllGlobals();
  });

  it("renders Security Operations Dashboard with backend overview & Phase 5 posture", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("simulation/status")) return jsonResponse({ status: "idle", scenario: "normal", tick_count: 0, speed: 1, started_at: null });
      if (url.includes("dashboard/overview")) {
        const isOneHour = url.includes("hours=1");
        return jsonResponse({
          time_range_hours: isOneHour ? 1 : 24,
          security_posture: "ELEVATED",
          threat_exposure_score: 54.2,
          exposure_breakdown: {
            attack_surface: 14.2,
            compromised_assets: 10.0,
            active_incidents: 18.0,
            policy_violations: 6.0,
            open_alerts: 6.0,
          },
          network_health_score: 96.2,
          total_nodes: 128,
          healthy_nodes: 124,
          compromised_nodes: 1,
          suspicious_nodes: 3,
          suspicious_only_nodes: 2,
          isolated_nodes: 1,
          active_incidents: 2,
          open_incidents: 2,
          critical_incidents: 1,
          total_detections: isOneHour ? 3 : 15,
          open_alerts: 2,
          suppressed_duplicates: 4,
          total_telemetry_events: 4200,
          active_connections: 180,
          blocked_connections: 4,
          policy_violations: 8,
          mttd_seconds: 1.4,
          mttd_samples: 12,
          mttr_seconds: 8.5,
          mttr_samples: 3,
          rules_total: 7,
          rules_enabled: 7,
          response_automation: {
            playbooks_total: 4,
            playbooks_enabled: 4,
            playbook_runs_total: 2,
            playbooks_awaiting_approval: 1,
            pending_approvals: 1,
            simulated_executed: 1,
            failed_actions: 0,
            rejected_actions: 0,
            rolled_back_actions: 0,
            active_controls: 2,
          },
          simulation_status: "idle",
          simulation_scenario: "network_recon",
          simulation: {
            session_uid: "SIM-LIVE-1",
            status: "idle",
            scenario: "network_recon",
            tick_count: 2,
            speed_multiplier: 1,
            events_processed: 12,
            detections_created: 3,
            incidents_created: 1,
            active_stage: null,
            effective_tick_seconds: 2,
          },
          severity_distribution: { LOW: 4, MEDIUM: 6, HIGH: 4, CRITICAL: 1 },
          zone_exposure: [
            { zone: "data-vault", total_assets: 10, healthy: 9, compromised: 1, suspicious: 0, isolated: 0, avg_risk: 42.5, max_risk: 82, open_incidents: 1 },
          ],
          top_risk_nodes: [
            { id: 1, code: "NS-DB-001", name: "Vault DB", zone: "data-vault", node_type: "database", status: "compromised", risk_score: 82.0, criticality: 5, exposure: 0.4, monitoring_level: "elevated", open_incidents: 1, detections: 3 },
          ],
          recent_events: [],
          recent_security_events: [
            { event_uid: "EVB-1", event_type: "detection", channel: "detection", source_module: "detection_analytics_engine", entity_type: "threat_detection", entity_id: "DET-1", severity: "HIGH", node_code: "NS-DB-001", summary: "High-Ratio Data Exfiltration triggered on NS-DB-001", timestamp: "2026-12-27T00:00:00Z" },
          ],
          recent_incidents: [],
          threat_activity: [{ hour: "12:00", events: 24, detections: 2, critical_detections: 1, suppressed: 0 }],
          executive_briefing: {
            headline: "Posture ELEVATED: 1 compromised asset requires investigation.",
            posture: "ELEVATED",
            source: "deterministic_live_synthesis",
            generated_at: "2026-12-27T00:00:00Z",
            findings: ["Threat Exposure Score is 54.2/100 across 128 assets."],
            recommended_actions: [{ label: "Investigate NS-DB-001", href: "/network", priority: "P1" }],
            synthetic_notice: "Synthetic only.",
          },
        });
      }
      if (url.includes("threat-intel/effectiveness")) {
        return jsonResponse({
          total_incidents: 3,
          incidents_by_status: { NEW: 2, CONTAINED: 1 },
          total_response_executions: 2,
          executions_by_status: { PENDING_APPROVAL: 1, SIMULATED_EXECUTED: 1 },
          simulated_execution_rate: 0.5,
          before_after_states_captured: 1,
          mean_detection_to_incident_seconds: 1.2,
          mean_incident_to_approval_seconds: 4.5,
          mean_approval_to_execution_seconds: 0.2,
          audit_event_count: 18,
          pipeline_run_count: 5,
          simulated_only: true,
        });
      }
      if (url.includes("threat-intel/indicators")) return jsonResponse({ items: [], pagination: { total: 42, page: 1, page_size: 1, pages: 42 } });
      if (url.includes("threat-intel/ml/status")) {
        return jsonResponse({
          active_model: "NodeTypeConditioned-Mahalanobis",
          model_version: "1.0.0",
          detector_model_version: "1.0.0",
          adapter_bundle_version: "4.4-dev-seed4600",
          training_dataset_id: "DS-P44-DEV-4600",
          training_seed: 4600,
          is_fallback: false,
          fallback_reason: null,
          calibration_method: "platt",
          calibration_split: "calibration",
          risk_band_mapper: "empirical_normal_percentiles",
          risk_band_reference_population: "calibration_normal",
          risk_band_sample_count: 250,
          explainer: "MahalanobisExplainer",
          supported_node_types: ["endpoint", "server"],
          seed: 4600,
        });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <SentinelProvider>
        <AuthBootstrap />
        <CommandCenterPage />
      </SentinelProvider>,
    );

    await waitFor(() => expect(screen.getByText("Command Center")).toBeInTheDocument());
    expect(screen.getAllByText("96.2%").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Exposure 54.2\/100/)).toBeInTheDocument();
    expect(screen.getByText("1.4s")).toBeInTheDocument();
    expect(screen.getByText(/MTTR 8\.5s/)).toBeInTheDocument();
    expect(screen.getByText(/Posture ELEVATED: 1 compromised asset/i)).toBeInTheDocument();
    expect(screen.getAllByText("NS-DB-001").length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText("42 normalized IOCs")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "1H" }));
    await waitFor(() => expect(screen.getAllByText(/Window 1H/).length).toBeGreaterThanOrEqual(1));
  });

  it("renders Digital Twin page with segment filters and reachability trace", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("simulation/status")) return jsonResponse({ status: "idle", scenario: "normal", tick_count: 0, speed: 1, started_at: null });
      if (url.includes("network/topology")) {
        return jsonResponse({
          nodes: [
            { id: 1, code: "NS-EPT-001", name: "Endpoint 1", node_type: "endpoint", status: "healthy", zone: "CORP", criticality: 2, exposure: 1, synthetic_ip: "10.0.1.10", risk_score: 12, tier: 4, updated_at: "2026-12-27T00:00:00Z", connection_count: 1, open_incident_count: 0 },
            { id: 2, code: "NS-DB-001", name: "Core DB", node_type: "database", status: "healthy", zone: "DATA", criticality: 5, exposure: 1, synthetic_ip: "10.0.9.10", risk_score: 20, tier: 2, updated_at: "2026-12-27T00:00:00Z", connection_count: 1, open_incident_count: 0 },
          ],
          connections: [{ id: 10, source_id: 1, target_id: 2, source_code: "NS-EPT-001", target_code: "NS-DB-001", link_type: "data", bandwidth_mbps: 1000, latency_ms: 2, active: true }],
          generated_at: "2026-12-27T00:00:00Z",
        });
      }
      if (url.includes("network/zones")) return jsonResponse({ items: [{ id: 1, code: "CORP", name: "Corporate", security_tier: 3 }, { id: 2, code: "DATA", name: "Data", security_tier: 1 }], total: 2 });
      if (url.includes("network/segmentation/violations")) {
        // Transcribed from backend/app/schemas/sentinel.py NetworkConnectionOut
        return jsonResponse({
          items: [
            {
              id: 101,
              source_id: 1,
              target_id: 2,
              source_code: "NS-EPT-001",
              target_code: "NS-DB-001",
              link_type: "data",
              bandwidth_mbps: 1000,
              latency_ms: 2,
              active: true,
              allowed_protocols: ["TCP", "TLS"],
              allowed_ports: [443, 5432],
              policy_status: "prohibited",
              enforcement_state: "unblocked",
              is_legacy: true,
              violation_reason: "Legacy endpoint-to-database path",
            },
            {
              id: 102,
              source_id: 1,
              target_id: 2,
              source_code: "NS-EPT-002",
              target_code: "NS-DB-002",
              link_type: "data",
              bandwidth_mbps: 1000,
              latency_ms: 2,
              active: true,
              allowed_protocols: [],
              allowed_ports: [],
              policy_status: "unclassified",
              enforcement_state: "unblocked",
              is_legacy: false,
              violation_reason: null,
            },
          ],
          pagination: { total: 2, page: 1, page_size: 50, pages: 1 },
        });
      }
      if (url.includes("network/policies")) {
        // Transcribed from backend/app/schemas/sentinel.py SegmentationPolicyOut
        return jsonResponse({
          items: [
            {
              id: 1,
              rule_uid: "POL-001",
              name: "Corp to Data Deny",
              source_zone_id: 1,
              target_zone_id: 2,
              source_zone_code: "CORP",
              target_zone_code: "DATA",
              action: "deny",
              allowed_protocols: ["TLS"],
              allowed_ports: [5432],
              min_trust_level: "privileged",
              priority: 10,
              enabled: true,
              description: "Deny direct corp to data",
            },
            {
              id: 2,
              rule_uid: "POL-002",
              name: "Incomplete Zone Policy",
              source_zone_id: 1,
              target_zone_id: 2,
              source_zone_code: "",
              target_zone_code: "",
              action: "restrict",
              allowed_protocols: [],
              allowed_ports: [],
              min_trust_level: "",
              priority: 20,
              enabled: true,
              description: "",
            },
          ],
          pagination: { total: 2, page: 1, page_size: 50, pages: 1 },
        });
      }
      if (url.includes("network/reachability")) {
        // Transcribed from backend/app/twin/reachability.py ReachabilityResult.to_dict()
        if (url.includes("destination=NS-MALFORMED")) {
          return jsonResponse({ source_code: "NS-EPT-001", destination_code: "NS-MALFORMED", mode: "effective", reachable: true, paths: [{ hop_count: 1 }] });
        }
        if (url.includes("destination=NS-UNREACH")) {
          return jsonResponse({ source_code: "NS-EPT-001", destination_code: "NS-UNREACH", mode: "policy_compliant", reachable: false, max_hops_applied: 4, paths: [], exclusions: [] });
        }
        return jsonResponse({
          source_code: "NS-EPT-001",
          destination_code: "NS-DB-001",
          mode: "effective",
          reachable: true,
          max_hops_applied: 4,
          paths: [
            { hop_count: 1, node_codes: ["NS-EPT-001", "NS-DB-001"], connection_ids: [10], edges: [] },
            { hop_count: 2, node_codes: ["NS-EPT-001", "NS-SRV-002", "NS-DB-001"], connection_ids: [11, 12], edges: [] },
          ],
          exclusions: [],
        });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <SentinelProvider>
        <NetworkPage />
      </SentinelProvider>,
    );

    // Violations tab assertions (id, multiple protocols/ports, empty arrays -> None specified)
    await waitFor(() => expect(screen.getByText("Enterprise Digital Twin")).toBeInTheDocument());
    expect(screen.getByText("TCP, TLS")).toBeInTheDocument();
    expect(screen.getByText("443, 5432")).toBeInTheDocument();
    expect(screen.getAllByText("None specified").length).toBeGreaterThanOrEqual(2);

    // Policies tab assertions (source_zone_code, target_zone_code, min_trust_level string, Unavailable)
    fireEvent.click(screen.getByRole("tab", { name: /policies/i }));
    await waitFor(() => expect(screen.getByText("CORP → DATA")).toBeInTheDocument());
    expect(screen.getByText("privileged")).toBeInTheDocument();
    expect(screen.getByText("Unavailable → Unavailable")).toBeInTheDocument();

    // Reachability tab assertions (multiple paths, zero paths, malformed response)
    fireEvent.click(screen.getByRole("tab", { name: /reachability/i }));
    fireEvent.change(screen.getByPlaceholderText(/Source node code/i), { target: { value: "NS-EPT-001" } });
    fireEvent.change(screen.getByPlaceholderText(/Destination code/i), { target: { value: "NS-DB-001" } });
    fireEvent.click(screen.getByRole("button", { name: /trace path/i }));
    await waitFor(() => expect(screen.getByText(/REACHABLE \(2 paths\)/i)).toBeInTheDocument());
    expect(screen.getByText("NS-EPT-001 → NS-DB-001 (1 hops)")).toBeInTheDocument();
    expect(screen.getByText("NS-EPT-001 → NS-SRV-002 → NS-DB-001 (2 hops)")).toBeInTheDocument();

    // Zero paths
    fireEvent.change(screen.getByPlaceholderText(/Destination code/i), { target: { value: "NS-UNREACH" } });
    fireEvent.click(screen.getByRole("button", { name: /trace path/i }));
    await waitFor(() => expect(screen.getByText("UNREACHABLE")).toBeInTheDocument());
    expect(screen.getByText(/No paths returned/i)).toBeInTheDocument();

    // Malformed response produces controlled error instead of crashing
    fireEvent.change(screen.getByPlaceholderText(/Destination code/i), { target: { value: "NS-MALFORMED" } });
    fireEvent.click(screen.getByRole("button", { name: /trace path/i }));
    await waitFor(() => expect(screen.getByText(/Malformed reachability path/i)).toBeInTheDocument());
  });

  it("enforces analyst auth on Threat Intel and supports IOC inspection + simulated enrichment", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("simulation/status")) return jsonResponse({ status: "idle", scenario: "normal", tick_count: 0, speed: 1, started_at: null });
      if (url.includes("threat-intel/indicators?") || url.endsWith("threat-intel/indicators")) {
        return jsonResponse({
          items: [
            {
              id: 1,
              indicator_uid: "IOC-100",
              source_id: 1,
              ioc_type: "ipv4",
              raw_value: "198.51.100.10",
              normalized_value: "198.51.100.10",
              status: "active",
              confidence: 0.92,
              severity: "HIGH",
              tags_json: ["c2"],
              provenance_json: [{ source: "local" }],
              first_seen: "2026-12-27T00:00:00Z",
              last_seen: "2026-12-27T00:00:00Z",
              expires_at: null,
            },
          ],
          pagination: { total: 1, page: 1, page_size: 25, pages: 1 },
        });
      }
      if (url.includes("threat-intel/sources")) return jsonResponse({ items: [] });
      if (url.includes("threat-intel/correlations")) return jsonResponse({ items: [], pagination: { total: 0, page: 1, page_size: 25, pages: 1 } });
      if (url.includes("/enrichments")) {
        return jsonResponse({
          items: [
            {
              enrichment_uid: "ENR-1",
              adapter_name: "local-deterministic-mock-enrichment",
              is_simulated: true,
              normalized_confidence: 0.88,
              freshness_status: "fresh",
              summary: "Local simulated enrichment summary",
              enriched_at: "2026-12-27T00:00:00Z",
            },
          ],
        });
      }
      if (init?.method === "POST" && url.includes("/enrich")) {
        return jsonResponse({
          enrichment_uid: "ENR-2",
          adapter_name: "local-deterministic-mock-enrichment",
          is_simulated: true,
          normalized_confidence: 0.88,
          freshness_status: "fresh",
          summary: "Local simulated enrichment summary",
          enriched_at: "2026-12-27T00:00:00Z",
        });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <SentinelProvider>
        <AuthBootstrap />
        <ThreatIntelPage />
      </SentinelProvider>,
    );

    await waitFor(() => expect(screen.getByText("198.51.100.10")).toBeInTheDocument());
    fireEvent.click(screen.getByText("198.51.100.10"));
    await waitFor(() => expect(screen.getByText("SIMULATED LOCAL ADAPTER")).toBeInTheDocument());
  });

  it("supports Phase 5 Incident lifecycle transition and ML Explainability evaluation", async () => {
    let currentStatus = "NEW";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("simulation/status")) return jsonResponse({ status: "idle", scenario: "normal", tick_count: 0, speed: 1, started_at: null });
      if (url.includes("threat-intel/incidents/P5-INC-1/transition") && init?.method === "POST") {
        currentStatus = "TRIAGED";
        return jsonResponse({ incident_uid: "P5-INC-1", status: "TRIAGED", timeline: [] });
      }
      if (url.includes("threat-intel/incidents/P5-INC-1")) {
        return jsonResponse({
          id: 1,
          incident_uid: "P5-INC-1",
          title: "Correlated C2 Beacon",
          description: "Test incident",
          severity: "HIGH",
          priority: "P2",
          risk_score: 78,
          status: currentStatus,
          assigned_to: null,
          evidence: [],
          notes: [
            { author: "alice-soc", note: "Verified IOC beacon", created_at: "2026-12-27T01:00:00Z" },
            { actor: "legacy-bot", note: "Legacy actor note", timestamp: "2026-12-27T00:30:00Z" },
            { note: "Anonymous fallback note" },
          ],
          timeline: [],
          created_at: "2026-12-27T00:00:00Z",
        });
      }
      if (url.includes("threat-intel/incidents")) {
        return jsonResponse({
          items: [{ id: 1, incident_uid: "P5-INC-1", title: "Correlated C2 Beacon", severity: "HIGH", priority: "P2", risk_score: 78, status: currentStatus, assigned_to: null, created_at: "2026-12-27T00:00:00Z" }],
          pagination: { total: 1, page: 1, page_size: 25, pages: 1 },
        });
      }
      if (url.includes("threat-intel/ml/status")) {
        return jsonResponse({
          active_model: "NodeTypeConditioned-Mahalanobis",
          model_version: "1.0.0",
          detector_model_version: "1.0.0",
          adapter_bundle_version: "4.4-dev-seed4600",
          training_dataset_id: "DS-P44-DEV-4600",
          training_seed: 4600,
          is_fallback: false,
          fallback_reason: null,
          calibration_method: "platt",
          calibration_split: "calibration",
          risk_band_mapper: "empirical_normal_percentiles",
          risk_band_reference_population: "calibration_normal",
          risk_band_sample_count: 250,
          explainer: "MahalanobisExplainer",
          supported_node_types: ["endpoint"],
          seed: 4600,
        });
      }
      if (url.includes("threat-intel/pipeline/process")) {
        return jsonResponse({
          status: "completed",
          latency_ms: 14.2,
          anomaly_score: 0.91,
          ml_assessment: {
            model_name: "NodeTypeConditioned-Mahalanobis",
            model_version: "1.0.0",
            detector_model_version: "1.0.0",
            adapter_bundle_version: "4.4-dev-seed4600",
            training_dataset_id: "DS-P44-DEV-4600",
            training_seed: 4600,
            is_fallback: false,
            fallback_reason: null,
            conditioning_fallback_used: true,
            conditioning_fallback_reason: "Unsupported node_type; fell back to global.",
            requested_node_type: "quantum_router",
            requested_temporal_regime: "maintenance_window",
            selected_profile_scope: "global",
            selected_profile_key: "global",
            anomaly_score: 0.91,
            threshold: 0.5,
            is_anomaly: true,
            confidence: 0.94,
            calibrated_probability: 0.82,
            calibration_method: "platt",
            calibration_split: "calibration",
            probability_epistemic_note: "Synthetic benchmark probability only.",
            risk_band: "HIGH",
            risk_band_reference_population: "calibration_normal",
            risk_band_sample_count: 250,
            risk_band_details: {},
            node_type_used: "global",
            temporal_regime: "maintenance_window",
            conditioning_context: {},
            missing_features: ["auth_failures"],
            feature_validation_fallback: true,
            explanation: {
              explanation_method: "precision_weighted_and_conditional_residual",
              top_features: [{ feature: "traffic_bytes", value: 980000, marginal_z: 4.1, conditional_residual: 3.2, signed_contribution: 12.4, role: "direct_driver" }],
              non_causality_disclaimer: "Statistical association only.",
              limitations: ["Substituted features may affect the assessment."],
            },
          },
          node_context: { node_id: null, node_found: null, node_type: "quantum_router" },
          warnings: [],
          correlations: [],
          incidents: [],
          assessments: [],
        });
      }
      return jsonResponse({});
    }) as typeof fetch;

    const { unmount } = render(
      <SentinelProvider>
        <AuthBootstrap />
        <IncidentsPage />
      </SentinelProvider>,
    );

    await waitFor(() => expect(screen.getByText("P5-INC-1")).toBeInTheDocument());
    fireEvent.click(screen.getByText("P5-INC-1"));
    await waitFor(() => expect(screen.getByRole("button", { name: "→ TRIAGED" })).toBeInTheDocument());
    expect(screen.getByText("alice-soc")).toBeInTheDocument();
    expect(screen.getByText("legacy-bot")).toBeInTheDocument();
    expect(screen.getByText("analyst")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "→ TRIAGED" }));
    fireEvent.click(screen.getByRole("button", { name: "Transition to TRIAGED" }));
    await waitFor(() => expect(currentStatus).toBe("TRIAGED"));
    unmount();

    render(
      <SentinelProvider>
        <AuthBootstrap />
        <MLExplainabilityPage />
      </SentinelProvider>,
    );
    await waitFor(() => expect(screen.getByText("NodeTypeConditioned-Mahalanobis")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /evaluate/i }));
    await waitFor(() => expect(screen.getByText(/GLOBAL FALLBACK \(global\)/i)).toBeInTheDocument());
    expect(screen.getByText(/Missing\/non-finite features substituted/i)).toBeInTheDocument();
  });

  it("renders Defensive Response Centre with simulated-only guarantee and approval confirmation", async () => {
    let exeStatus = "PENDING_APPROVAL";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("simulation/status")) return jsonResponse({ status: "idle", scenario: "normal", tick_count: 0, speed: 1, started_at: null });
      if (url.includes("/approve") && init?.method === "POST") {
        exeStatus = "SIMULATED_EXECUTED";
        return jsonResponse({ execution_uid: "P5-RSP-1", status: "SIMULATED_EXECUTED" });
      }
      if (url.includes("threat-intel/response/executions")) {
        return jsonResponse({
          items: [
            {
              execution_uid: "P5-RSP-1",
              incident_id: 1,
              action_type: "isolate_node",
              risk_level: "HIGH",
              target_ref: "NS-EPT-001",
              status: exeStatus,
              simulated: true,
              state_diff: exeStatus === "SIMULATED_EXECUTED" ? [{ target: "NS-EPT-001", field: "status", before: "compromised", after: "isolated" }] : [],
              timeline: [
                { step: "target_validated", status: "completed", timestamp: "2026-12-27T00:00:00Z", actor: "soc-analyst", detail: "Validated NS-EPT-001" },
              ],
              requested_at: "2026-12-27T00:00:00Z",
            },
          ],
          pagination: { total: 1, page: 1, page_size: 25, pages: 1 },
        });
      }
      if (url.includes("threat-intel/response/catalogue")) return jsonResponse({ actions: { isolate_node: { risk_level: "HIGH", description: "Simulated", simulated_only: true } }, simulated_only: true });
      if (url.includes("soar/playbooks")) {
        return jsonResponse({
          items: [
            {
              id: 1,
              playbook_uid: "PB-RANSOMWARE-CONTAIN",
              name: "Ransomware & Encryption Containment",
              description: "Quarantine file & isolate endpoint",
              enabled: true,
              trigger_event_type: "detection",
              conditions: { min_severity: "HIGH", min_risk_score: 70 },
              steps: [{ step_order: 1, action_type: "quarantine_file", target_strategy: "synthetic_file", require_human_approval: true }],
              require_approval: true,
              auto_rollback_on_failure: true,
              runs_count: 1,
              is_builtin: true,
              created_by: "system",
              created_at: "2026-12-27T00:00:00Z",
              updated_at: "2026-12-27T00:00:00Z",
            },
          ],
        });
      }
      if (url.includes("soar/playbook-runs")) return jsonResponse({ items: [] });
      if (url.includes("soar/controls")) {
        return jsonResponse({
          items: [
            {
              control_uid: "CTL-1",
              execution_uid: "P5-RSP-1",
              control_type: "disabled_account",
              target_ref: "svc-sim",
              node_code: "NS-EPT-001",
              status: "ACTIVE",
              details: {},
              created_at: "2026-12-27T00:00:00Z",
              rolled_back_at: null,
            },
          ],
        });
      }
      if (url.includes("threat-intel/effectiveness")) return jsonResponse({ total_incidents: 1, incidents_by_status: {}, total_response_executions: 1, executions_by_status: { PENDING_APPROVAL: 1 }, simulated_execution_rate: 0, before_after_states_captured: 0, mean_detection_to_incident_seconds: null, mean_incident_to_approval_seconds: null, mean_approval_to_execution_seconds: null, audit_event_count: 2, simulated_only: true });
      if (url.includes("threat-intel/incidents")) return jsonResponse({ items: [], pagination: { total: 0, page: 1, page_size: 50, pages: 1 } });
      if (url.includes("threat-intel/audit")) return jsonResponse({ items: [], pagination: { total: 0, page: 1, page_size: 25, pages: 1 } });
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <SentinelProvider>
        <AuthBootstrap />
        <DefensiveResponsePage />
      </SentinelProvider>,
    );

    await waitFor(() => expect(screen.getByText(/SIMULATED ONLY:/i)).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByText("P5-RSP-1").length).toBeGreaterThan(0));
    expect(screen.getByText("Validated NS-EPT-001")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm approve" }));
    await waitFor(() => expect(exeStatus).toBe("SIMULATED_EXECUTED"));

    fireEvent.click(screen.getByRole("tab", { name: /Automated Playbooks/i }));
    await waitFor(() => expect(screen.getByText("Ransomware & Encryption Containment")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: /Active Sandbox Controls/i }));
    await waitFor(() => expect(screen.getByText("CTL-1")).toBeInTheDocument());
  });

  it("supports unified Audit Ledger, Persistent Simulation Step, and AI Investigator Q&A", async () => {
    let stepped = false;
    let speedUpdated = false;
    let replayed = false;
    let stopped = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("status") && !url.includes("simulation") && !url.includes("ml")) {
        return jsonResponse({ status: "ok", analyst_auth_required: false, synthetic_environment: true });
      }
      if (url.includes("simulation/step") && init?.method === "POST") {
        stepped = true;
        return jsonResponse({ status: "running", scenario: "network_recon", tick_count: 1, speed_multiplier: 1, events_processed: 5, detections_created: 1, incidents_created: 1, tick_seconds: 2, active_incidents: 1, isolated_nodes: 0, synthetic_environment: true, session_uid: "SIM-1", name: "Sim", seed: 42 });
      }
      if (url.includes("simulation/speed") && init?.method === "POST") {
        speedUpdated = true;
        return jsonResponse({ id: 1, session_uid: "SIM-1", name: "Sim", status: "running", scenario: "network_recon", target_node_code: "NS-GW-001", seed: 42, tick_count: 1, speed_multiplier: 2, events_processed: 5, detections_created: 1, incidents_created: 1, tick_seconds: 2, active_incidents: 1, isolated_nodes: 0, synthetic_environment: true });
      }
      if (url.includes("simulation/replay") && init?.method === "POST") {
        replayed = true;
        return jsonResponse({ id: 2, session_uid: "SIM-2", name: "Replay Sim", status: "running", scenario: "network_recon", target_node_code: "NS-GW-001", seed: 42, tick_count: 0, speed_multiplier: 2, events_processed: 0, detections_created: 0, incidents_created: 0, tick_seconds: 2, active_incidents: 0, isolated_nodes: 0, synthetic_environment: true });
      }
      if (url.includes("simulation/stop") && init?.method === "POST") {
        stopped = true;
        return jsonResponse({
          id: 2,
          session_uid: "SIM-2",
          name: "Replay Sim",
          status: "stopped",
          scenario: "network_recon",
          target_node_code: "NS-GW-001",
          seed: 42,
          tick_count: 1,
          speed_multiplier: 2,
          events_processed: 5,
          detections_created: 1,
          incidents_created: 1,
          tick_seconds: 2,
          active_incidents: 0,
          isolated_nodes: 0,
          synthetic_environment: true,
          evaluation_report: {
            session_uid: "SIM-2",
            scenario_key: "network_recon",
            scenario_name: "Network Reconnaissance Simulation",
            difficulty_level: "beginner",
            status: "stopped",
            outcome: "PASSED",
            defense_score: 86,
            ticks_executed: 1,
            speed_multiplier: 2,
            events_processed: 5,
            detections_created: 1,
            detection_rate_pct: 20,
            incidents_created: 1,
            incidents_mitigated: 1,
            actions_executed: 1,
            containment_coverage_pct: 100,
            affected_assets_targeted: ["NS-GW-001"],
            detection_opportunities: ["Connection rate spike detected"],
            response_opportunities: ["Elevate perimeter monitoring"],
            success_conditions_evaluated: [{ criterion: "Detect ingress scan burst", met: true, detail: "1 detection triggered" }],
            failure_conditions_triggered: [{ criterion: "Missed recon sweep", triggered: false, detail: "Flagged within 1 tick" }],
            timeline_execution: [],
            generated_at: "2026-12-27T00:01:00Z",
            synthetic_disclaimer: "SYNTHETIC SANDBOX EVALUATION ONLY.",
          },
        });
      }
      if (url.includes("simulation/status")) {
        return jsonResponse({
          id: replayed ? 2 : 1,
          session_uid: replayed ? "SIM-2" : "SIM-1",
          name: "Sim",
          status: stopped ? "stopped" : stepped ? "running" : "idle",
          scenario: "network_recon",
          target_node_code: "NS-GW-001",
          seed: 42,
          tick_count: stepped ? 1 : 0,
          speed_multiplier: speedUpdated ? 2 : 1,
          events_processed: stepped ? 5 : 0,
          detections_created: stepped ? 1 : 0,
          incidents_created: stepped ? 1 : 0,
          tick_seconds: 2,
          active_incidents: stepped && !stopped ? 1 : 0,
          isolated_nodes: 0,
          synthetic_environment: true,
        });
      }
      if (url.includes("simulation/scenarios")) {
        return jsonResponse({
          scenarios: [
            {
              key: "network_recon",
              name: "Network Reconnaissance Simulation",
              description: "Simulated perimeter scanning and service discovery",
              difficulty_level: "beginner",
              scenario_type: "multi_stage_campaign",
              default_target: "NS-GW-001",
              intensity: 1.4,
              stages_json: [
                {
                  stage_id: "recon_port_sweep",
                  tick_offset: 1,
                  title: "Ingress Edge Sweep",
                  vector: "network_flood",
                  target_code: "NS-GW-001",
                  category: "Unexpected connection patterns",
                  severity: "MEDIUM",
                  mitre_technique: "T1046 Network Service Discovery",
                  detection_opportunity: "High connection frequency spike",
                  defensive_opportunity: "Elevate telemetry sampling",
                },
              ],
              affected_assets_json: ["NS-GW-001"],
              detection_opportunities_json: ["Connection rate spike"],
              response_opportunities_json: ["Elevate monitoring"],
              is_builtin: true,
              synthetic_only: true,
            },
            { key: "credential_storm", name: "Credential Storm", description: "Burst auth failures", difficulty_level: "intermediate", scenario_type: "single_vector", default_target: "NS-SRV-003", intensity: 1.6, is_builtin: true, synthetic_only: true },
          ],
        });
      }
      if (url.includes("simulation/runs")) {
        return jsonResponse({
          items: [{ id: 1, session_uid: "SIM-1", name: "Sim", status: "idle", scenario: "network_recon", target_node_code: "NS-GW-001", seed: 42, intensity: 1.4, speed_multiplier: 1, tick_count: 1, events_processed: 5, detections_created: 1, incidents_created: 1, outcome: "PASSED", defense_score: 86, campaign_uid: null, active_stage: null, started_at: "2026-12-27T00:00:00Z", ended_at: null }],
        });
      }
      if (url.includes("audit/summary")) {
        return jsonResponse({ total_audit_records: 14, platform_audit_count: 8, threat_intel_audit_count: 6, event_bus_count: 22, top_actions: [] });
      }
      if (url.includes("audit/events")) {
        return jsonResponse({
          items: [{ uid: "AUD-1", source: "platform", timestamp: "2026-12-27T00:00:00Z", actor: "soc-analyst", action: "asset.create", object_type: "network_node", object_id: "NS-SRV-900", outcome: "success", details: {} }],
          pagination: { total: 1, page: 1, page_size: 30, pages: 1 },
        });
      }
      if (url.includes("events/recent")) {
        return jsonResponse({
          items: [{ event_uid: "EVT-BUS-1", event_type: "node", channel: "node", source_module: "asset_registry", entity_type: "network_node", entity_id: "NS-SRV-900", severity: "INFO", payload: { code: "NS-SRV-900" }, timestamp: "2026-12-27T00:00:00Z" }],
          source: "event_bus_buffer",
        });
      }
      if (url.includes("response/actions")) {
        return jsonResponse({ items: [], pagination: { total: 0, page: 1, page_size: 20, pages: 1 } });
      }
      if (url.includes("incidents?")) {
        return jsonResponse({
          items: [{ id: 1, incident_uid: "INC-10", title: "Exfil Alert", node_id: 2, node_code: "NS-SRV-002", node_name: "Server 2", node_status: "compromised", detection_id: 1, simulation_session_id: null, severity: "HIGH", status: "open", risk_score: 79, analyst_decision: null, timeline: [], created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z", closed_at: null, threat_category: "Unusual data transfer", anomaly_score: 0.9 }],
          pagination: { total: 1, page: 1, page_size: 50, pages: 1 },
        });
      }
      if (url.includes("intelligence/assessment/1")) {
        return jsonResponse({
          incident: { id: 1, incident_uid: "INC-10", title: "Exfil Alert", node_id: 2, node_code: "NS-SRV-002", node_name: "Server 2", node_status: "compromised", detection_id: 1, simulation_session_id: null, severity: "HIGH", status: "open", risk_score: 79, analyst_decision: null, timeline: [], created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z", closed_at: null, threat_category: "Unusual data transfer", anomaly_score: 0.9 },
          assessment: { id: 1, incident_id: 1, node_id: 2, risk_score: 79, risk_category: "High", explanation: "Elevated egress anomaly", evidence: [], assessed_at: "2026-12-27T00:00:00Z" },
          summary: "Exfil alert on NS-SRV-002",
          threat_classification: "Unusual data transfer",
          severity: "HIGH",
          risk_score: 79,
          evidence: [],
          potential_business_impact: "Critical data exposure",
          recommendations: [],
          recovery_recommendations: [],
          confidence: 0.91,
          confidence_definition: "Normalized confidence",
          explanation_source: "deterministic",
          simulation_notice: "Synthetic simulation only.",
          approval_status: "pending",
        });
      }
      if (url.includes("intelligence/investigation/1")) {
        return jsonResponse({
          incident: { id: 1, incident_uid: "INC-10" },
          summary: "Unified investigation summary",
          explanation_source: "deterministic",
          risk_score: 79,
          priority: "P2",
          confidence: 0.91,
          evidence: [],
          missing_evidence: [],
          mitre_techniques: [{ technique_id: "T1041", name: "Exfiltration Over C2 Channel", tactic: "Exfiltration", evidence_basis: "Egress spike" }],
          blast_radius: { policy_violations_on_node: 1, reachable_critical_databases: [{ target_code: "NS-DB-001", target_name: "DB 1", min_hops: 2, sample_path: ["NS-SRV-002", "NS-DB-001"] }] },
          attack_chain: [
            { step: 1, stage: "Initial Anomalous Telemetry", timestamp: "2026-12-27T00:00:00Z", source_ref: "EVT-10", detail: "Egress spike observed", confidence: 0.9, status: "observed" },
          ],
          action_consequences: [
            { action_type: "isolate_node", label: "Isolate NS-SRV-002", already_executed: false, execution_count: 0, consequence_summary: "Severs lateral links.", service_impact: "Blocks node traffic", blast_radius_effect: "Blocks DB reachability", reversible: true },
          ],
          recommendations: [],
          simulation_notice: "Synthetic simulation only.",
        });
      }
      if (url.includes("intelligence/investigate") && init?.method === "POST") {
        return jsonResponse({ answer: "Blast-radius path reaches NS-DB-001 in 2 hops; isolate NS-SRV-002.", explanation_source: "deterministic" });
      }
      return jsonResponse({});
    }) as typeof fetch;

    const { unmount: u1 } = render(
      <SentinelProvider>
        <SimulationPage />
      </SentinelProvider>,
    );
    await waitFor(() => expect(screen.getByText("SIM-1")).toBeInTheDocument());
    expect(screen.getAllByText(/Network Reconnaissance Simulation/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Step 1 Tick/i }));
    await waitFor(() => expect(stepped).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: /^2x$/i }));
    await waitFor(() => expect(speedUpdated).toBe(true));
    fireEvent.click(screen.getAllByRole("button", { name: /Replay/i })[0]);
    await waitFor(() => expect(replayed).toBe(true));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Stop$/i })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: /^Stop$/i }));
    await waitFor(() => expect(stopped).toBe(true));
    await waitFor(() => expect(screen.getByText(/Evaluation Report · Network Reconnaissance Simulation/i)).toBeInTheDocument());
    expect(screen.getByText("86/100")).toBeInTheDocument();
    u1();

    const { unmount: u2 } = render(
      <SentinelProvider>
        <AuditLedgerPage />
      </SentinelProvider>,
    );
    await waitFor(() => expect(screen.getByText(/NS-SRV-900/)).toBeInTheDocument());
    expect(screen.getByText("asset.create")).toBeInTheDocument();
    u2();

    render(
      <SentinelProvider>
        <IntelligenceConsole />
      </SentinelProvider>,
    );
    await waitFor(() => expect(screen.getByText("T1041")).toBeInTheDocument());
    expect(screen.getByText("Initial Anomalous Telemetry")).toBeInTheDocument();
    expect(screen.getByText("NOT YET EXECUTED")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Ask$/i }));
    await waitFor(() => expect(screen.getByText(/Blast-radius path reaches NS-DB-001/i)).toBeInTheDocument());
  });

  it("renders upgraded Threat Detection Analytics Engine with alert provenance, acknowledgement, and rule toggles", async () => {
    let ackCalled = false;
    let ruleToggled = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("status") && !url.includes("simulation") && !url.includes("ml")) {
        return jsonResponse({ status: "ok", analyst_auth_required: false, synthetic_environment: true });
      }
      if (url.includes("detection/stats")) {
        return jsonResponse({
          total_detections: 1,
          open_alerts: ackCalled ? 0 : 1,
          acknowledged_alerts: ackCalled ? 1 : 0,
          suppressed_duplicates: 2,
          severity_distribution: { LOW: 0, MEDIUM: 0, HIGH: 1, CRITICAL: 0 },
          mean_anomaly_score: 0.78,
          mean_risk_score: 84,
          mean_confidence: 0.91,
          rules_total: 1,
          rules_enabled: ruleToggled ? 0 : 1,
          model: { model_name: "IsolationForest-TS", model_version: "2.0.0-ts" },
          synthetic_only: true,
        });
      }
      if (url.includes("detection/rules/RULE-THRESH-BRUTEFORCE") && init?.method === "PATCH") {
        ruleToggled = true;
        return jsonResponse({ rule_uid: "RULE-THRESH-BRUTEFORCE", enabled: false });
      }
      if (url.includes("detection/rules")) {
        return jsonResponse({
          items: [
            {
              id: 1,
              rule_uid: "RULE-THRESH-BRUTEFORCE",
              name: "Authentication Brute-Force Threshold",
              description: "Flags auth bursts exceeding threshold",
              rule_type: "threshold",
              category: "Suspicious authentication activity",
              severity: "HIGH",
              enabled: !ruleToggled,
              priority: 20,
              conditions: { min_auth_failures: 8 },
              window_seconds: 300,
              suppression_window_seconds: 60,
              mitre_technique: "T1110 Brute Force",
              recommended_investigation: "Inspect auth logs on source and destination.",
              hits_count: 1,
              suppressed_count: 2,
              is_builtin: true,
              created_by: "system",
              created_at: "2026-12-27T00:00:00Z",
              updated_at: "2026-12-27T00:00:00Z",
            },
          ],
        });
      }
      if (url.includes("detection/threats/1/acknowledge") && init?.method === "POST") {
        ackCalled = true;
        return jsonResponse({ id: 1, detection_uid: "DET-901", alert_status: "acknowledged" });
      }
      if (url.includes("detection/threats")) {
        return jsonResponse({
          items: [
            {
              id: 1,
              detection_uid: "DET-901",
              telemetry_event_id: 10,
              node_id: 3,
              node_code: "NS-SRV-003",
              node_name: "Auth Core",
              source_ip: "10.20.1.3",
              destination_node_id: 8,
              destination_node_code: "NS-DB-001",
              destination_node_name: "Vault DB",
              destination_ip: "10.30.1.1",
              destination_port: 5432,
              protocol: "PostgreSQL",
              detected_at: "2026-12-27T00:00:00Z",
              last_seen_at: "2026-12-27T00:00:20Z",
              model_name: "IsolationForest-TS",
              model_version: "2.0.0-ts",
              anomaly_score: 0.78,
              threshold: 0.56,
              confidence: 0.91,
              confidence_definition: "Composite multi-signal confidence",
              signal_agreement: "2 corroborating engine signal(s): rule_engine, behavioral_ml",
              is_anomaly: true,
              threat_category: "Suspicious authentication activity",
              severity: "HIGH",
              risk_score: 84,
              risk_breakdown: { rule_component: 27, behavioral_component: 24, correlation_component: 18, criticality_component: 15, composite_risk_score: 84 },
              rule_uid: "RULE-THRESH-BRUTEFORCE",
              rule_name: "Authentication Brute-Force Threshold",
              rule_type: "threshold",
              matched_rules: [{ rule_uid: "RULE-THRESH-BRUTEFORCE", rule_name: "Authentication Brute-Force Threshold", rule_type: "threshold", severity: "HIGH" }],
              explanation: "Failed auth attempts (16) exceeded threshold (8).",
              classification_reason: "Primary rule Authentication Brute-Force Threshold (threshold); composite risk 84/100.",
              evidence: {
                originating_event_uid: "EVB-100",
                why_flagged: ["[Authentication Brute-Force Threshold] Failed auth attempts (16) exceeded configured threshold (8)."],
                rule_conditions: [{ rule_uid: "RULE-THRESH-BRUTEFORCE", rule_name: "Authentication Brute-Force Threshold", rule_type: "threshold", metric: "auth_failures", operator: ">=", threshold: 8, observed: 16, explanation: "Exceeded" }],
                correlated_event_uids: ["EVT-90"],
                ioc_matches: [],
              },
              recommended_investigation: "Verify destination DB service accounts.",
              feature_contributions: { top_features: [{ feature: "auth_failures", label: "Auth Failures", value: 16, abs_z_score: 4.5, contribution: 0.8 }] },
              incident_id: 1,
              related_incidents: [{ id: 1, incident_uid: "INC-901", title: "Suspicious authentication activity on NS-SRV-003", status: "open", severity: "HIGH", risk_score: 84, node_code: "NS-SRV-003" }],
              alert_status: ackCalled ? "acknowledged" : "open",
              suppressed_count: 2,
              originating_event_uid: "EVB-100",
            },
          ],
          pagination: { total: 1, page: 1, page_size: 60, pages: 1 },
        });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <SentinelProvider>
        <DetectionPage />
      </SentinelProvider>,
    );

    await waitFor(() => expect(screen.getAllByText("DET-901").length).toBeGreaterThan(0));
    expect(screen.getByText(/Event Engine Origin: EVB-100/i)).toBeInTheDocument();
    expect(screen.getByText(/\+2 suppressed/i)).toBeInTheDocument();
    expect(screen.getByText(/Verify destination DB service accounts/i)).toBeInTheDocument();
    expect(screen.getByText("INC-901")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Acknowledge Alert/i }));
    await waitFor(() => expect(ackCalled).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: /Detection Rules Engine/i }));
    await waitFor(() => expect(screen.getByText("RULE-THRESH-BRUTEFORCE · T1110 Brute Force")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /^ENABLED$/i }));
    await waitFor(() => expect(ruleToggled).toBe(true));
  });
});
