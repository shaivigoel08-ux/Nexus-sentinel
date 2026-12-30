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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { buildApiUrl } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { ComparisonPanel } from "@/components/analytics/ComparisonPanel";
import { IncidentReportPanel } from "@/components/analytics/IncidentReportPanel";
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
  Panel,
  Tabs,
  formatNumber,
} from "@/components/ui";
import type { AnalyticsOverview, AuditSummary } from "@/types/sentinel";

const COLORS = ["#39E6FF", "#f59e0b", "#FF6E8E", "#FF365F", "#94a3b8", "#318BFF"];
const tooltipStyle = {
  contentStyle: {
    backgroundColor: "#0b1018",
    border: "1px solid #1f2b3d",
    borderRadius: "4px",
    fontSize: "11px",
    fontFamily: "var(--font-mono)",
    color: "#e8eef7",
  },
};

function fmtSec(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (val < 60) return `${val.toFixed(1)}s`;
  return `${(val / 60).toFixed(1)}m`;
}

export default function AnalyticsPage() {
  const { refreshToken } = useSentinel();
  const [tab, setTab] = useState("overview");
  const [hours, setHours] = useState("24");
  const [severity, setSeverity] = useState("");
  const [category, setCategory] = useState("");

  const {
    data,
    loading,
    error,
    refetch,
  } = useApi<AnalyticsOverview>(
    "analytics/overview",
    {
      hours: hours !== "" ? Number(hours) : 0,
      severity: severity || undefined,
      category: category || undefined,
    },
    refreshToken,
  );
  const { data: auditSummary } = useApi<AuditSummary>("audit/summary", undefined, refreshToken);

  function exportAnalytics(format: "csv" | "pdf") {
    const url = buildApiUrl("analytics/export", {
      format,
      hours: hours !== "" ? Number(hours) : 0,
      severity: severity || undefined,
      category: category || undefined,
    });
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="SECTOR 10 / THREAT ANALYTICS & EXECUTIVE REPORTING"
        title="Threat Analytics & Reports"
        description="SQLite-derived threat trends, severity analysis, detection & false-positive metrics, response effectiveness, historical/simulation comparisons, and PDF/CSV incident reports."
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <select value={hours} onChange={(e) => setHours(e.target.value)} className="input w-auto py-1.5 text-[11px]" aria-label="Time range">
              <option value="1">Last 1h</option>
              <option value="6">Last 6h</option>
              <option value="24">Last 24h</option>
              <option value="168">Last 7d</option>
              <option value="">All time</option>
            </select>
            <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="input w-auto py-1.5 text-[11px]" aria-label="Severity filter">
              <option value="">All severities</option>
              {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category filter"
              className="input w-36 py-1.5 text-[11px]"
            />
            <button type="button" onClick={() => exportAnalytics("csv")} className="btn-ghost py-1.5">
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-glow" /> CSV
            </button>
            <button type="button" onClick={() => exportAnalytics("pdf")} className="btn-primary py-1.5">
              <FileText className="h-3.5 w-3.5" /> PDF
            </button>
          </div>
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Threat Analytics" },
          { id: "performance", label: "Detection & Response Perf." },
          { id: "compare", label: "Comparisons" },
          { id: "reports", label: "Incident Reports" },
        ]}
      />

      {tab === "reports" ? (
        <IncidentReportPanel refreshToken={refreshToken} />
      ) : loading && !data ? (
        <LoadingState label="Computing analytics from stored SQLite records..." />
      ) : error ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : !data ? (
        <EmptyState />
      ) : tab === "compare" ? (
        <ComparisonPanel runs={data.simulation_runs ?? []} refreshToken={refreshToken} />
      ) : tab === "performance" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              label="Detection Precision"
              value={data.detection_performance?.precision_pct !== null && data.detection_performance?.precision_pct !== undefined ? `${data.detection_performance.precision_pct}%` : "—"}
              hint={`${data.detection_performance?.true_positives ?? 0} TP / ${data.detection_performance?.false_positives ?? 0} FP`}
              tone="emerald"
            />
            <KpiCard
              label="False-Positive Rate"
              value={`${data.false_positive_analysis?.false_positive_rate_pct ?? 0}%`}
              hint={`${data.false_positive_analysis?.dismissed_or_rejected_alerts ?? 0} dismissed · ${data.false_positive_analysis?.normal_baseline_flagged ?? 0} normal flagged`}
              tone="amber"
            />
            <KpiCard
              label="Duplicate Suppression"
              value={`${data.detection_performance?.suppression_ratio_pct ?? 0}%`}
              hint={`${data.detection_performance?.suppressed_duplicates ?? 0} duplicates suppressed`}
              tone="cyan"
            />
            <KpiCard
              label="Containment Success"
              value={data.response_performance.containment_success_rate_pct !== null && data.response_performance.containment_success_rate_pct !== undefined ? `${data.response_performance.containment_success_rate_pct}%` : "—"}
              hint={`${data.response_performance.playbook_runs ?? 0} playbook run(s)`}
              tone="violet"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Panel title="Detection Rule Performance" subtitle="Hits, suppressions, and false-positive attribution by rule" bodyClassName="p-0">
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th>Engine</th>
                      <th>Hits</th>
                      <th>Suppressed</th>
                      <th>FP Rate</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono text-[11px] tabular">
                    {(data.detection_performance?.by_rule ?? []).map((r) => {
                      const fpPct = r.hits > 0 ? ((r.fp_count / r.hits) * 100).toFixed(1) : "0.0";
                      return (
                        <tr key={r.rule_uid}>
                          <td>
                            <span className="text-ice">{r.name}</span>
                            <span className="block text-[9px] text-cyan-glow">{r.rule_uid}</span>
                          </td>
                          <td><Badge value={r.rule_type} /></td>
                          <td className="text-amber-glow">{r.hits}</td>
                          <td className="text-cyan-glow">{r.suppressed}</td>
                          <td>{fpPct}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel title="Response Effectiveness Scorecard" subtitle="Computed strictly from stored response & audit records">
              <div className="grid grid-cols-2 gap-2.5 font-mono text-xs tabular">
                {([
                  ["MTTD", `${fmtSec(data.response_performance.mttd_seconds)} (${data.response_performance.mttd_samples ?? 0})`, "text-cyan-glow"],
                  ["MTTR", `${fmtSec(data.response_performance.mttr_seconds)} (${data.response_performance.mttr_samples ?? 0})`, "text-emerald-glow"],
                  ["Approvals / Exec", data.response_performance.approvals, "text-emerald-glow"],
                  ["Rejections", data.response_performance.rejections, "text-rose-glow"],
                  ["Recoveries", data.response_performance.recoveries, "text-cyan-glow"],
                  ["Failed Actions", data.response_performance.failed_actions ?? 0, "text-rose-glow"],
                  ["Rolled Back", data.response_performance.rolled_back_actions ?? 0, "text-amber-glow"],
                  ["Audit Events", data.response_performance.audit_events, "text-ice"],
                ] as const).map(([label, val, cls]) => (
                  <div key={label} className="rounded border border-border/70 bg-void/50 p-2.5">
                    <span className="text-[9px] uppercase text-muted">{label}</span>
                    <p className={`mt-1 text-base font-semibold ${cls}`}>{val}</p>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          <Panel title="False-Positive Breakdown by Category" subtitle={data.false_positive_analysis?.note ?? ""} bodyClassName="p-0">
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Total Alerts</th>
                    <th>False Positives</th>
                    <th>FP Rate</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-[11px] tabular">
                  {(data.false_positive_analysis?.by_category ?? []).map((c) => (
                    <tr key={c.category}>
                      <td className="font-sans text-ice">{c.category}</td>
                      <td>{c.total}</td>
                      <td className={c.false_positives > 0 ? "text-amber-glow" : "text-muted"}>{c.false_positives}</td>
                      <td>{c.fp_rate_pct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            <KpiCard label="Total Incidents" value={data.total_incidents} tone="rose" icon={<ShieldAlert className="h-3.5 w-3.5" />} />
            <KpiCard label="Resolution Rate" value={`${formatNumber(data.resolution_rate, 1)}%`} tone="emerald" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />
            <KpiCard label="Mean Confidence" value={`${Math.round(data.mean_detection_confidence * 100)}%`} tone="cyan" />
            <KpiCard label="Network Health" value={`${formatNumber(data.network_health_score, 1)}%`} tone="emerald" icon={<TrendingUp className="h-3.5 w-3.5" />} />
            <KpiCard label="MTTD" value={fmtSec(data.response_performance.mttd_seconds)} tone="cyan" />
            <KpiCard label="MTTR" value={fmtSec(data.response_performance.mttr_seconds)} tone="amber" />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <Panel title="Historical Threat Trends" subtitle="Telemetry volume vs detections by time bucket" className="xl:col-span-7">
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.threat_trends} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="2 4" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                    <Tooltip {...tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Line type="monotone" dataKey="events" stroke="#39E6FF" strokeWidth={2} dot={false} name="Telemetry" />
                    <Line type="monotone" dataKey="detections" stroke="#FF365F" strokeWidth={2} dot={false} name="Detections" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Security Posture Over Time" subtitle="Health Index vs Exposure Score across buckets" className="xl:col-span-5">
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.network_health_history} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="2 4" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                    <Tooltip {...tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Line type="monotone" dataKey="health_score" stroke="#318BFF" strokeWidth={2} dot={false} name="Health" />
                    <Line type="monotone" dataKey="exposure_score" stroke="#f59e0b" strokeWidth={1.8} dot={false} name="Exposure" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <Panel title="Attack Category Distribution" subtitle="Classification frequency across stored detections" className="xl:col-span-6">
              <div className="h-[230px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.category_distribution} layout="vertical" margin={{ top: 8, right: 16, left: 28, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="2 4" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fill: "#8093ad", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="category" tick={{ fill: "#8093ad", fontSize: 9 }} axisLine={false} tickLine={false} width={125} />
                    <Tooltip {...tooltipStyle} />
                    <Bar dataKey="count" radius={[0, 3, 3, 0]} name="Detections">
                      {data.category_distribution.map((entry, idx) => (
                        <Cell key={entry.category} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Incident Severity Analysis" subtitle="Open vs resolved incidents with average risk score" className="xl:col-span-6">
              <div className="h-[230px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.incident_severity_analysis ?? []} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="2 4" vertical={false} />
                    <XAxis dataKey="severity" tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                    <Tooltip {...tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Bar dataKey="open" stackId="a" fill="#FF365F" name="Open" />
                    <Bar dataKey="resolved" stackId="a" fill="#318BFF" name="Resolved" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <Panel title="Asset Risk Rankings" subtitle="Highest-risk synthetic assets linked to stored detections & incidents" bodyClassName="p-0">
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Zone</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Risk Score</th>
                    <th>Detections</th>
                    <th>Open Incidents</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-[11px] tabular">
                  {data.top_risk_nodes.map((node) => (
                    <tr key={node.node_id}>
                      <td>
                        <Link href={`/network?search=${encodeURIComponent(node.code)}`} className="font-semibold text-cyan-glow hover:underline">
                          {node.code}
                        </Link>
                      </td>
                      <td className="text-[10px] uppercase text-muted">{node.zone ?? "—"}</td>
                      <td className="text-muted">{node.node_type}</td>
                      <td><Badge value={node.status} /></td>
                      <td className="text-amber-glow">{formatNumber(node.risk_score, 1)}</td>
                      <td>{node.detections}</td>
                      <td className={node.open_incidents > 0 ? "text-rose-glow" : "text-muted"}>{node.open_incidents}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          {auditSummary && (
            <div className="grid grid-cols-2 gap-3 rounded-md border border-border bg-panel p-3 font-mono text-xs sm:grid-cols-4 tabular">
              <div><span className="text-[9px] text-muted">TOTAL AUDITS</span><p className="text-base font-semibold text-ice">{formatNumber(auditSummary.total_audit_records)}</p></div>
              <div><span className="text-[9px] text-muted">PLATFORM LOGS</span><p className="text-base font-semibold text-emerald-glow">{formatNumber(auditSummary.platform_audit_count)}</p></div>
              <div><span className="text-[9px] text-muted">THREAT INTEL LOGS</span><p className="text-base font-semibold text-slate-300">{formatNumber(auditSummary.threat_intel_audit_count)}</p></div>
              <div className="flex items-center justify-between">
                <div><span className="text-[9px] text-muted">EVENT BUS</span><p className="text-base font-semibold text-cyan-glow">{formatNumber(auditSummary.event_bus_count)}</p></div>
                <Activity className="h-4 w-4 text-cyan-glow/60" />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
