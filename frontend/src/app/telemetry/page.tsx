"use client";

import { useState } from "react";
import { Activity, ChevronLeft, ChevronRight, Send, ShieldAlert } from "lucide-react";
import { apiPost, ApiError } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
  Panel,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { Paginated, TelemetryEvent, TelemetryStats } from "@/types/sentinel";

const SCENARIOS = [
  "normal",
  "credential_storm",
  "exfiltration_surge",
  "resource_hijack",
  "network_flood",
  "packet_loss_anomaly",
];

interface GenerateResult {
  generated: number;
  scenario: string;
  target_node_code: string | null;
  detections_created: number;
  incidents_created: number;
  model_version: string;
}

export default function TelemetryPage() {
  const { refreshToken, refresh } = useSentinel();
  const [page, setPage] = useState(1);
  const [scenarioFilter, setScenarioFilter] = useState("");
  const [nodeCode, setNodeCode] = useState("");
  const [formScenario, setFormScenario] = useState("credential_storm");
  const [formCount, setFormCount] = useState(5);
  const [formTarget, setFormTarget] = useState("NS-SRV-003");
  const [formSeed, setFormSeed] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formResult, setFormResult] = useState<GenerateResult | null>(null);

  const { data: stats } = useApi<TelemetryStats>("telemetry/stats", undefined, refreshToken);
  const {
    data: events,
    loading,
    error,
    refetch,
  } = useApi<Paginated<TelemetryEvent>>(
    "telemetry/events",
    { page, page_size: 25, scenario: scenarioFilter || undefined, node_code: nodeCode || undefined },
    refreshToken,
  );

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setFormResult(null);
    try {
      const result = await apiPost<GenerateResult>("telemetry/generate", {
        count: formCount,
        scenario: formScenario,
        target_node_code: formScenario === "normal" ? null : formTarget || null,
        seed: formSeed ? Number(formSeed) : null,
      });
      setFormResult(result);
      setPage(1);
      refresh();
      refetch();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : "Unable to generate synthetic telemetry");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 03 / SYNTHETIC TELEMETRY"
        title="Telemetry Stream"
        description="Inspect generated synthetic network events and feed controlled scenarios into the live Isolation Forest pipeline. Every event is stored in PostgreSQL (or local SQLite fallback)."
      />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Stored Events" value={formatNumber(stats?.total_events)} tone="cyan" icon={<Activity className="h-4 w-4" />} />
        <KpiCard label="Normal Events" value={formatNumber(stats?.normal_events)} tone="emerald" />
        <KpiCard label="Anomalous Scenarios" value={formatNumber(stats?.anomalous_scenario_events)} tone="amber" />
        <KpiCard label="ML Detections" value={formatNumber(stats?.ml_detections)} tone="rose" icon={<ShieldAlert className="h-4 w-4" />} />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-4">
        <Panel title="Generate Synthetic Batch" subtitle="Real ML evaluation runs on every generated event" className="xl:col-span-1">
          <form onSubmit={handleGenerate} className="space-y-3.5">
            <div>
              <label className="label" htmlFor="scenario">Scenario</label>
              <select
                id="scenario"
                className="input text-xs"
                value={formScenario}
                onChange={(e) => setFormScenario(e.target.value)}
              >
                {SCENARIOS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label" htmlFor="count">Events (1-100)</label>
                <input
                  id="count"
                  type="number"
                  min={1}
                  max={100}
                  className="input text-xs"
                  value={formCount}
                  onChange={(e) => setFormCount(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="label" htmlFor="seed">Seed (optional)</label>
                <input
                  id="seed"
                  type="number"
                  min={0}
                  placeholder="random"
                  className="input text-xs"
                  value={formSeed}
                  onChange={(e) => setFormSeed(e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="target">Target Node Code</label>
              <input
                id="target"
                className="input font-mono text-xs"
                value={formTarget}
                onChange={(e) => setFormTarget(e.target.value)}
                placeholder="NS-SRV-003"
                disabled={formScenario === "normal"}
              />
            </div>
            <button type="submit" disabled={submitting} className="btn-primary w-full">
              <Send className="h-3.5 w-3.5" /> {submitting ? "Generating & evaluating..." : "Generate Telemetry"}
            </button>
            {formError && <p className="rounded border border-rose-glow/40 bg-rose-glow/10 p-2 text-[11px] text-rose-glow">{formError}</p>}
            {formResult && (
              <div className="rounded-lg border border-emerald-glow/35 bg-emerald-glow/5 p-3 text-[11px]">
                <p className="font-semibold text-emerald-glow">Ingestion complete</p>
                <p className="mt-1 font-mono text-ice/85">
                  {formResult.generated} events · {formResult.detections_created} detections ·{" "}
                  {formResult.incidents_created} incidents
                </p>
                <p className="mt-0.5 text-muted">Model {formResult.model_version}</p>
              </div>
            )}
          </form>
        </Panel>

        <Panel
          title="Event Ledger"
          subtitle="Most recent synthetic telemetry records"
          className="xl:col-span-3"
          action={
            <div className="flex items-center gap-2">
              <input
                value={nodeCode}
                onChange={(e) => {
                  setNodeCode(e.target.value);
                  setPage(1);
                }}
                placeholder="Node code"
                className="input w-32 font-mono text-[11px]"
              />
              <select
                value={scenarioFilter}
                onChange={(e) => {
                  setScenarioFilter(e.target.value);
                  setPage(1);
                }}
                className="input w-40 text-[11px]"
              >
                <option value="">All scenarios</option>
                {SCENARIOS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          }
          bodyClassName="p-0"
        >
          {loading && !events ? (
            <LoadingState />
          ) : error ? (
            <ErrorState message={error} onRetry={refetch} />
          ) : !events || events.items.length === 0 ? (
            <EmptyState message="No telemetry events match the current filters." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>Source</th>
                      <th>Scenario</th>
                      <th>Traffic</th>
                      <th>Auth Fail</th>
                      <th>Packet Loss</th>
                      <th>Protocol</th>
                      <th>Label</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.items.map((ev) => (
                      <tr key={ev.id}>
                        <td className="font-mono text-[10px] text-muted">{formatTime(ev.timestamp)}</td>
                        <td className="font-mono text-cyan-glow/90">{ev.source_code}</td>
                        <td className="font-mono text-[11px]">{ev.scenario_tag}</td>
                        <td className="font-mono">{formatNumber(ev.traffic_bytes, 0)} B</td>
                        <td className="font-mono">{formatNumber(ev.auth_failures, 1)}</td>
                        <td className="font-mono">{formatNumber(ev.packet_loss_pct, 2)}%</td>
                        <td className="font-mono text-[10px] text-muted">{ev.protocol}</td>
                        <td><Badge value={ev.synthetic_label} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-border/60 px-4 py-3 text-[11px] text-muted">
                <span>{events.pagination.total} total events · page {events.pagination.page} of {events.pagination.pages}</span>
                <div className="flex gap-2">
                  <button type="button" className="btn-ghost px-2 py-1" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost px-2 py-1"
                    disabled={page >= events.pagination.pages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}
