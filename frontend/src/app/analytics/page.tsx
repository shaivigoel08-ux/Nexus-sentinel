"use client";

import { useState } from "react";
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
import type { AnalyticsOverview } from "@/types/sentinel";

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
  const [hours, setHours] = useState("");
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
      hours: hours ? Number(hours) : undefined,
      severity: severity || undefined,
      category: category || undefined,
    },
    refreshToken,
  );

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 08 / THREAT INTELLIGENCE ANALYTICS"
        title="Threat Analytics"
        description="Aggregated trends, severity distributions, top-risk synthetic assets and response effectiveness computed directly from stored backend records."
        action={
          <div className="flex flex-wrap gap-2">
            <select value={hours} onChange={(e) => setHours(e.target.value)} className="input w-auto text-[11px]">
              <option value="">All time</option>
              <option value="1">Last 1h</option>
              <option value="6">Last 6h</option>
              <option value="24">Last 24h</option>
            </select>
            <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="input w-auto text-[11px]">
              <option value="">All severities</option>
              {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category filter"
              className="input w-40 text-[11px]"
            />
          </div>
        }
      />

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
            <Panel title="Threat Trends" subtitle="Telemetry volume vs ML detections by hour" className="xl:col-span-2">
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.threat_trends} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip {...tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Line type="monotone" dataKey="events" stroke="#22d3ee" strokeWidth={2} dot={false} name="Telemetry" />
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
            <Panel title="Network Health History" subtitle="Derived from hourly detection density and traffic baseline">
              <div className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.network_health_history} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip {...tooltipStyle} />
                    <Line type="monotone" dataKey="health_score" stroke="#34d399" strokeWidth={2} dot={false} name="Health" />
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
                        <td className="font-mono text-cyan-glow/90">{node.code}</td>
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

            <Panel title="Response Performance" subtitle="Audit-derived approval and recovery metrics">
              <div className="space-y-2.5">
                {([
                  ["Approvals", data.response_performance.approvals, "text-emerald-glow"],
                  ["Rejections", data.response_performance.rejections, "text-rose-glow"],
                  ["Recoveries", data.response_performance.recoveries, "text-cyan-glow"],
                  ["Audit Events", data.response_performance.audit_events, "text-violet-glow"],
                ] as const).map(([label, value, color]) => (
                  <div key={label} className="flex items-center justify-between rounded-lg border border-border/60 bg-void/40 px-3 py-2 text-xs">
                    <span className="text-muted">{label}</span>
                    <span className={`font-mono ${color}`}>{formatNumber(value)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between rounded-lg border border-cyan-glow/30 bg-cyan-glow/5 px-3 py-2 text-xs">
                  <span className="text-muted">Mean Response (min)</span>
                  <span className="font-mono text-cyan-glow">
                    {formatNumber(data.response_performance.mean_response_minutes, 2)} ({data.response_performance.samples} samples)
                  </span>
                </div>
                <p className="flex items-center gap-1.5 pt-1 text-[10px] text-muted">
                  <Activity className="h-3 w-3 text-cyan-glow" /> Metrics reflect synthetic response actions only.
                </p>
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
