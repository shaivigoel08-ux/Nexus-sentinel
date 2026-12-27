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
        return jsonResponse({
          network_health_score: 96.2,
          total_nodes: 128,
          healthy_nodes: 124,
          suspicious_nodes: 3,
          isolated_nodes: 1,
          open_incidents: 2,
          critical_incidents: 1,
          total_detections: 15,
          total_telemetry_events: 4200,
          active_simulation_status: "idle",
          severity_distribution: { LOW: 4, MEDIUM: 6, HIGH: 4, CRITICAL: 1 },
          recent_detections: [],
          recent_incidents: [],
          recent_events: [],
          top_risk_nodes: [],
          trend_series: [],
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
    expect(screen.getByText("96.2%")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("42 normalized IOCs")).toBeInTheDocument());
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
          items: [{ execution_uid: "P5-RSP-1", incident_id: 1, action_type: "isolate_node", target_ref: "NS-EPT-001", status: exeStatus, simulated: true, requested_at: "2026-12-27T00:00:00Z" }],
          pagination: { total: 1, page: 1, page_size: 25, pages: 1 },
        });
      }
      if (url.includes("threat-intel/response/catalogue")) return jsonResponse({ actions: { isolate_node: { risk_level: "HIGH", description: "Simulated", simulated_only: true } }, simulated_only: true });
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
    await waitFor(() => expect(screen.getByText("P5-RSP-1")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm approve" }));
    await waitFor(() => expect(exeStatus).toBe("SIMULATED_EXECUTED"));
  });
});
