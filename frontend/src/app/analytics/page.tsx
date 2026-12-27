"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, CheckCircle2, ShieldAlert, TrendingUp } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { API_BASE } from "@/services/api";
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
  Panel,
  formatNumber,
} from "@/components/ui";
import type { AnalyticsComparison, AnalyticsOverview, AuditSummary } from "@/types/sentinel";

const COLORS = ["#22d3ee", "#fbbf24", "#fb7185", "#e11d48", "#a78bfa", "#34d399"];
const tooltipStyle = {
  contentStyle: {
    backgroundColor: "#0e1625",
    border: "1px solid #1d2c44",
    borderRadius: "8px",
    fontSize: "11px",
    color: "#e6f0ff",
  },
};

export default function AnalyticsPage() {
  const { refreshToken } = useSentinel();
  const [hours, setHours] = useState("24");
  const [severity, setSeverity] = useState("");
  const [category, setCategory] = useState("");
  const [comparisonMode, setComparisonMode] = useState<"periods" | "runs">("periods");
  const [runA, setRunA] = useState("");
  const [runB, setRunB] = useState("");
  const {
    data,
    loading,
    error,
    refetch,
  } = useApi<AnalyticsOverview>(
    "analytics/overview",
    {
      hours: hours ? Number(hours) : undefined,
      severity: severity || undefined,
      category: category || undefined,
    },
    refreshToken,
  );
  const { data: auditSummary } = useApi<AuditSummary>("audit/summary", undefined, refreshToken);
  const defaultRunA = data?.simulation_runs[0]?.id;
  const defaultRunB = data?.simulation_runs[1]?.id ?? defaultRunA;
  const { data: comparison, loading: comparisonLoading, error: comparisonError } = useApi<AnalyticsComparison>(
    "analytics/compare",
    {
      mode: comparisonMode,
      hours: Math.min(168, Math.max(1, Number(hours) || 24)),
      run_a: comparisonMode === "runs" ? (runA ? Number(runA) : defaultRunA) : undefined,
      run_b: comparisonMode === "runs" ? (runB ? Number(runB) : defaultRunB) : undefined,
    },
    refreshToken,
  );
  const exportQuery = new URLSearchParams({
    hours,
    ...(severity ? { severity } : {}),
    ...(category.trim() ? { category: category.trim() } : {}),
  }).toString();

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 08 / THREAT INTELLIGENCE ANALYTICS"
        title="Threat Analytics"
        description="Aggregated trends, severity distributions, top-risk synthetic assets and response effectiveness computed directly from stored backend records."
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <select value={hours} onChange={(e) => setHours(e.target.value)} className="input w-auto text-[11px]" aria-label="Analytics time range">
            <option value="0">All time</option>
            <option value="1">Last 1h</option>
            <option value="6">Last 6h</option>
            <option value="24">Last 24h</option>
            <option value="168">Last 7d</option>
            <option value="720">Last 30d</option>
          </select>
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            className="input w-auto text-[11px]"
            aria-label="Analytics severity"
          >
            <option value="">All severities</option>
            {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <input
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Category filter"
            aria-label="Category filter"
            className="input w-40 text-[11px]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`${API_BASE}/analytics/export?${exportQuery}&format=csv`}
            className="btn-ghost"
            aria-disabled={!API_BASE}
            onClick={(event) => {
              if (!API_BASE) event.preventDefault();
            }}
          >
            Export CSV
          </a>
          <a
            href={`${API_BASE}/analytics/export?${exportQuery}&format=pdf`}
            className="btn-primary"
            aria-disabled={!API_BASE}
            onClick={(event) => {
              if (!API_BASE) event.preventDefault();
            }}
          >
            Executive PDF
          </a>
        </div>
      </div>

      {loading && !data ? (
        <LoadingState label="Computing analytics from stored records..." />
      ) : error ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : !data ? (
        <EmptyState />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Total Incidents" value={data.total_incidents} tone="rose" icon={<ShieldAlert className="h-4 w-4" />} />
            <KpiCard label="Resolution Rate" value={`${formatNumber(data.resolution_rate, 1)}%`} tone="emerald" icon={<CheckCircle2 className="h-4 w-4" />} />
            <KpiCard label="Mean Confidence" value={formatNumber(data.mean_detection_confidence, 3)} tone="violet" />
            <KpiCard label="Network Health" value={`${formatNumber(data.network_health_score, 1)}%`} tone="cyan" icon={<TrendingUp className="h-4 w-4" />} />
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <Panel title="Historical Threat Trends" subtitle="Stored telemetry events and detections across the selected range" className="xl:col-span-2">
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.threat_trends} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip {...tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Line type="monotone" dataKey="events" stroke="#38bdf8" strokeWidth={2} dot={false} name="Telemetry events" />
                    <Line type="monotone" dataKey="detections" stroke="#fb7185" strokeWidth={2} dot={false} name="Detections" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Severity Mix" subtitle="Detection distribution by severity tier">
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.severity_distribution.filter((s) => s.count > 0)}
                      dataKey="count"
                      nameKey="severity"
                      innerRadius={55}
                      outerRadius={86}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {data.severity_distribution.map((entry, idx) => (
                        <Cell key={entry.severity} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip {...tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Panel title="Security Posture Over Time" subtitle="Derived index from stored detections and telemetry; not a point-in-time snapshot">
              <div className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.network_health_history} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip {...tooltipStyle} />
                    <Line type="monotone" dataKey="health_score" stroke="#34d399" strokeWidth={2} dot={false} name="Posture index" />
                    <Line type="monotone" dataKey="exposure_score" stroke="#fbbf24" strokeWidth={1.5} dot={false} name="Exposure index" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Threat Categories" subtitle="Classification frequency across stored detections">
              <div className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.category_distribution}
                    layout="vertical"
                    margin={{ top: 8, right: 18, left: 40, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 5" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis
                      type="category"
                      dataKey="category"
                      tick={{ fill: "#7d90a9", fontSize: 9 }}
                      axisLine={false}
                      tickLine={false}
                      width={110}
                      tickFormatter={(v: string) => v.replaceAll("_", " ")}
                    />
                    <Tooltip {...tooltipStyle} />
                    <Bar dataKey="count" radius={[0, 4, 4, 0]} name="Detections">
                      {data.category_distribution.map((entry, idx) => (
                        <Cell key={entry.category} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <Panel title="Incident Severity Analysis" subtitle="Recorded incidents by tier and lifecycle state">
              <div className="h-[220px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.incident_severity_analysis} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="severity" tick={{ fill: "#7d90a9", fontSize: 9 }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip {...tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 9 }} />
                    <Bar dataKey="open" stackId="incidents" fill="#fb7185" name="Active" />
                    <Bar dataKey="resolved" stackId="incidents" fill="#34d399" name="Resolved" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Detection Performance" subtitle="Outcomes derived from stored detection and telemetry labels">
              <div className="grid grid-cols-2 gap-2">
                {[
                  ["Detections", data.detection_performance.total_detections],
                  ["True positives", data.detection_performance.true_positives],
                  ["False positives", data.detection_performance.false_positives],
                  ["Precision", data.detection_performance.precision_pct === null ? "N/A" : `${data.detection_performance.precision_pct}%`],
                  ["Detection rate", data.detection_performance.detection_rate_pct === null ? "N/A" : `${data.detection_performance.detection_rate_pct}%`],
                  ["Suppressed dupes", data.detection_performance.suppressed_duplicates],
                ].map(([label, value]) => (
                  <div key={label} className="rounded border border-border/60 bg-void/40 px-3 py-2">
                    <p className="font-mono text-[9px] uppercase tracking-wide text-muted">{label}</p>
                    <p className="mt-1 font-mono text-sm font-semibold tabular text-ice">{value}</p>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[10px] leading-relaxed text-muted">
                Detections linked to normal-labeled telemetry or dismissed by an analyst count as false positives.
              </p>
            </Panel>

            <Panel title="False-Positive Analysis" subtitle={`Recorded false-positive rate · ${data.false_positive_analysis.total_alerts} alerts`}>
              {data.false_positive_analysis.by_category.length > 0 ? (
                <>
                  <div className="h-[195px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={data.false_positive_analysis.by_category}
                        layout="vertical"
                        margin={{ top: 6, right: 12, left: 18, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 5" horizontal={false} />
                        <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fill: "#7d90a9", fontSize: 9 }} axisLine={false} tickLine={false} />
                        <YAxis
                          type="category"
                          dataKey="category"
                          width={100}
                          tick={{ fill: "#7d90a9", fontSize: 9 }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(value: string) => value.replaceAll("_", " ")}
                        />
                        <Tooltip {...tooltipStyle} />
                        <Bar dataKey="fp_rate_pct" fill="#f59e0b" radius={[0, 3, 3, 0]} name="False positives" unit="%" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <p className="text-[10px] leading-relaxed text-muted">{data.false_positive_analysis.note}</p>
                </>
              ) : (
                <p className="py-10 text-center font-mono text-[10px] text-muted">No classified detections in this range.</p>
              )}
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <Panel title="Top Risk Assets" subtitle="Highest risk synthetic nodes with correlated detections" className="xl:col-span-2" bodyClassName="p-0">
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Node</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th>Risk</th>
                      <th>Detections</th>
                      <th>Open Incidents</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.top_risk_nodes.map((node) => (
                      <tr key={node.node_id}>
                        <td>
                          <Link href={`/network?search=${encodeURIComponent(node.code)}`} className="font-mono text-cyan-glow/90 hover:underline">
                            {node.code}
                          </Link>
                        </td>
                        <td className="text-[11px]">{node.node_type}</td>
                        <td><Badge value={node.status} /></td>
                        <td className="font-mono text-amber-glow">{formatNumber(node.risk_score, 1)}</td>
                        <td className="font-mono">{node.detections}</td>
                        <td className="font-mono">{node.open_incidents}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel title="Response Effectiveness" subtitle="Executed and failed actions from recorded response events">
              <div className="space-y-2.5">
                {([
                  ["Successful actions", data.response_performance.approvals, "text-emerald-glow"],
                  ["Rejections", data.response_performance.rejections, "text-rose-glow"],
                  ["Recoveries", data.response_performance.recoveries, "text-cyan-glow"],
                  ["Failed / rolled back", data.response_performance.failed_actions + data.response_performance.rolled_back_actions, "text-amber-glow"],
                  ["Playbook runs", data.response_performance.playbook_runs, "text-violet-glow"],
                  ["Audit events", data.response_performance.audit_events, "text-muted"],
                ] as const).map(([label, value, color]) => (
                  <div key={label} className="flex items-center justify-between rounded-lg border border-border/60 bg-void/40 px-3 py-2 text-xs">
                    <span className="text-muted">{label}</span>
                    <span className={`font-mono ${color}`}>{formatNumber(value)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between rounded-lg border border-cyan-glow/30 bg-cyan-glow/5 px-3 py-2 text-xs">
                  <span className="text-muted">Mean time to respond</span>
                  <span className="font-mono text-cyan-glow">
                    {data.response_performance.mttr_seconds === null ? "N/A" : `${formatNumber(data.response_performance.mean_response_minutes, 2)} min`}
                    <span className="ml-1 text-[10px] text-muted">({data.response_performance.mttr_samples} samples)</span>
                  </span>
                </div>
                <div className="flex items-center justify-between px-1 text-[10px]">
                  <span className="text-muted">Containment success</span>
                  <span className="font-mono text-emerald-glow">
                    {data.response_performance.containment_success_rate_pct === null ? "N/A" : `${data.response_performance.containment_success_rate_pct}%`}
                  </span>
                </div>
                <p className="flex items-center gap-1.5 pt-1 text-[10px] text-muted">
                  <Activity className="h-3 w-3 text-cyan-glow" />
                  MTTD {data.response_performance.mttd_seconds === null ? "N/A" : `${formatNumber(data.response_performance.mttd_seconds, 1)}s`}
                  ({data.response_performance.mttd_samples} samples) · stored synthetic records only.
                </p>
              </div>
            </Panel>
          </div>

          <Panel
            title="Comparative Analysis"
            subtitle="Compare adjacent stored time periods or distinct simulation sessions"
            action={
              <div className="flex items-center gap-2">
                <select
                  aria-label="Comparison mode"
                  value={comparisonMode}
                  onChange={(event) => setComparisonMode(event.target.value as "periods" | "runs")}
                  className="input w-auto text-[10px]"
                >
                  <option value="periods">Historical periods</option>
                  <option value="runs">Simulation runs</option>
                </select>
                {comparisonMode === "periods" ? (
                  <span className="font-mono text-[9px] text-muted">Last {Math.min(168, Math.max(1, Number(hours) || 24))}h vs prior window</span>
                ) : data.simulation_runs.length > 0 ? (
                  <>
                    <select
                      aria-label="First simulation run"
                      value={runA || String(defaultRunA ?? "")}
                      onChange={(event) => setRunA(event.target.value)}
                      className="input max-w-36 text-[10px]"
                    >
                      {data.simulation_runs.map((run) => (
                        <option key={run.id} value={run.id}>{run.scenario} · {run.session_uid}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Second simulation run"
                      value={runB || String(defaultRunB ?? "")}
                      onChange={(event) => setRunB(event.target.value)}
                      className="input max-w-36 text-[10px]"
                    >
                      {data.simulation_runs.map((run) => (
                        <option key={run.id} value={run.id}>{run.scenario} · {run.session_uid}</option>
                      ))}
                    </select>
                  </>
                ) : null}
              </div>
            }
          >
            {comparisonLoading ? (
              <p className="py-8 text-center font-mono text-[10px] text-muted">Comparing stored records…</p>
            ) : comparisonError ? (
              <p role="alert" className="py-6 text-center text-xs text-amber-glow">
                {comparisonMode === "runs" ? "At least two completed simulation sessions are needed for a run comparison." : comparisonError}
              </p>
            ) : !comparison ? (
              <p className="py-8 text-center font-mono text-[10px] text-muted">Comparison data is not available.</p>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[9px] text-muted">
                  {comparison.mode === "runs" ? (
                    <>
                      <span>A · {comparison.run_a.scenario} / {comparison.run_a.session_uid} / seed {comparison.run_a.seed}</span>
                      <span>B · {comparison.run_b.scenario} / {comparison.run_b.session_uid} / seed {comparison.run_b.seed}</span>
                    </>
                  ) : (
                    <>
                      <span>Current · {new Date(comparison.current_period.start).toLocaleString()}</span>
                      <span>Previous · {new Date(comparison.prior_period.start).toLocaleString()}</span>
                    </>
                  )}
                  <span className="text-emerald-glow">Source · {comparison.data_provenance}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="data-table">
                    <thead>
                      <tr><th>Metric</th><th>Period / Run A</th><th>Period / Run B</th><th>Delta</th></tr>
                    </thead>
                    <tbody>
                      {comparison.metrics.map((metric) => (
                        <tr key={metric.metric}>
                          <td>{metric.metric}</td>
                          <td className="font-mono tabular">{metric.label_a}</td>
                          <td className="font-mono tabular">{metric.label_b}</td>
                          <td className="font-mono tabular">
                            {metric.delta === null ? "—" : `${metric.delta > 0 ? "+" : ""}${metric.delta}`}
                            {metric.pct_change !== undefined && metric.pct_change !== null ? ` (${metric.pct_change > 0 ? "+" : ""}${metric.pct_change}%)` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Panel>

          <Link href="/reports" className="panel flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:border-cyan-glow/45">
            <div>
              <p className="text-xs font-semibold text-ice">Incident Executive Reports</p>
              <p className="mt-1 font-mono text-[10px] text-muted">Evidence-backed chronology, assets, impact, response actions, recovery and PDF / CSV export</p>
            </div>
            <span className="font-mono text-[10px] text-cyan-glow">Open reporting center →</span>
          </Link>

          {auditSummary && (
            <Panel title="Unified Security Audit Breakdown" subtitle="Cross-module compliance counters from /api/v1/audit/summary" className="mt-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono text-xs">
                <div className="rounded-lg border border-border/60 bg-void/40 p-3">
                  <span className="text-[10px] text-muted">TOTAL AUDITS</span>
                  <p className="mt-1 text-lg font-semibold text-ice">{formatNumber(auditSummary.total_audit_records)}</p>
                </div>
                <div className="rounded-lg border border-border/60 bg-void/40 p-3">
                  <span className="text-[10px] text-muted">PLATFORM LOGS</span>
                  <p className="mt-1 text-lg font-semibold text-emerald-glow">{formatNumber(auditSummary.platform_audit_count)}</p>
                </div>
                <div className="rounded-lg border border-border/60 bg-void/40 p-3">
                  <span className="text-[10px] text-muted">THREAT INTEL LOGS</span>
                  <p className="mt-1 text-lg font-semibold text-violet-glow">{formatNumber(auditSummary.threat_intel_audit_count)}</p>
                </div>
                <div className="rounded-lg border border-border/60 bg-void/40 p-3">
                  <span className="text-[10px] text-muted">EVENT BUS RECORDS</span>
                  <p className="mt-1 text-lg font-semibold text-cyan-glow">{formatNumber(auditSummary.event_bus_count)}</p>
                </div>
              </div>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
