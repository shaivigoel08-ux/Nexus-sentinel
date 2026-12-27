import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SentinelProvider } from "@/contexts/SentinelContext";
import ExecutiveReportsPage from "@/app/reports/page";

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("Executive incident reports", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.stubGlobal(
      "WebSocket",
      class {
        onopen: (() => void) | null = null;
        onmessage: ((event: { data: string }) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: (() => void) | null = null;
        close() {}
      },
    );
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("simulation/status")) return jsonResponse({ status: "idle", scenario: "normal", tick_count: 0 });
      if (url.endsWith("/reports/incidents")) {
        return jsonResponse({
          items: [{
            id: 7,
            incident_uid: "INC-REPORT-007",
            p5_incident_uid: null,
            title: "Synthetic evidence-backed incident",
            severity: "HIGH",
            status: "open",
            risk_score: 78,
            node_code: "NS-SRV-007",
            node_name: "Server 007",
            alerts_count: 1,
            actions_count: 0,
            created_at: "2026-12-27T10:00:00Z",
            closed_at: null,
          }],
          data_provenance: "stored_sqlite_records_only",
        });
      }
      if (url.includes("/reports/incidents/7")) {
        return jsonResponse({
          report_uid: "RPT-INC-REPORT-007",
          generated_at: "2026-12-27T10:05:00Z",
          data_provenance: "stored_sqlite_records_only",
          synthetic_disclaimer: "Synthetic-only evidence.",
          incident: {
            id: 7,
            incident_uid: "INC-REPORT-007",
            p5_incident_uid: null,
            title: "Synthetic evidence-backed incident",
            severity: "HIGH",
            status: "open",
            p5_status: null,
            risk_score: 78,
            created_at: "2026-12-27T10:00:00Z",
            updated_at: "2026-12-27T10:00:00Z",
            closed_at: null,
            analyst_decision: null,
          },
          executive_summary: "Stored incident record INC-REPORT-007 remains open on NS-SRV-007.",
          incident_chronology: [],
          affected_assets: [{
            role: "primary_source",
            code: "NS-SRV-007",
            name: "Server 007",
            node_type: "server",
            zone: "core",
            criticality: 4,
            exposure: 0.4,
            synthetic_ip: "10.0.0.7",
            current_status: "suspicious",
            risk_score: 78,
            monitoring_level: "elevated",
          }],
          evidence: { detections: [], ioc_correlations: [] },
          attack_classification: {
            threat_category: null,
            severity: "HIGH",
            risk_score: 78,
            source_type: "ml_detection",
            scenario_tag: null,
            mitre_techniques: [],
            matched_rules: [],
          },
          business_impact_assessment: {
            impact_level: "HIGH",
            primary_asset_criticality: 4,
            primary_zone: "core",
            prohibited_links_on_asset: 0,
            reachable_critical_databases: [],
            rationale: "Derived from stored topology state.",
          },
          actions_performed: [],
          recovery_status: {
            incident_status: "open",
            p5_status: null,
            node_status: "suspicious",
            active_links: 2,
            blocked_links: 0,
            open_alerts_remaining: 1,
            closed_at: null,
            recovered_verified: false,
          },
          recommendations: [],
        });
      }
      if (url.includes("dashboard/overview")) return jsonResponse({});
      if (url.includes("events/recent")) return jsonResponse({ items: [] });
      return jsonResponse({});
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllGlobals();
  });

  it("shows a stored incident dossier and offers both export formats", async () => {
    render(
      <SentinelProvider>
        <ExecutiveReportsPage />
      </SentinelProvider>,
    );

    expect(await screen.findByText("Stored incident record INC-REPORT-007 remains open on NS-SRV-007.")).toBeInTheDocument();
    expect(screen.getByText(/Provenance: stored_sqlite_records_only/)).toBeInTheDocument();
    expect(screen.getByText(/No recommendation records are attached/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /CSV/ }).getAttribute("href")).toContain("format=csv");
    expect(screen.getByRole("link", { name: /PDF report/ }).getAttribute("href")).toContain("format=pdf");
  });
});
