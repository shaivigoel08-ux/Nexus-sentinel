"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  BrainCircuit,
  KeyRound,
  Network,
  PlayCircle,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { analystTokenHeader } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { Badge, EmptyState, ErrorState, KpiCard, LoadingState, Panel, formatNumber, formatTime } from "@/components/ui";
import type { DashboardOverview, Paginated, Phase5EffectivenessMetrics, Phase5MLStatus, ThreatIndicator } from "@/types/sentinel";

const SEVERITY_COLORS: Record<string, string> = {
  LOW: "#34d399",
  MEDIUM: "#fbbf24",
  HIGH: "#fb7185",
  CRITICAL: "#e11d48",
};

const chartTooltip = {
  contentStyle: {
    backgroundColor: "#0e1625",
    border: "1px solid #1d2c44",
    borderRadius: "8px",
    fontSize: "11px",
    color: "#e6f0ff",
  },
};

export default function CommandCenterPage() {
  const { refreshToken, connectionState, analystToken, setAuthModalOpen } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const { data, loading, error, refetch } = useApi<DashboardOverview>("dashboard/overview", undefined, refreshToken);
  const { data: p5Eff } = useApi<Phase5EffectivenessMetrics>(
    analystToken ? "threat-intel/effectiveness" : null,
    undefined,
    refreshToken,
    authHeaders,
  );
  const { data: p5Iocs } = useApi<Paginated<ThreatIndicator>>(
    analystToken ? "threat-intel/indicators" : null,
    { page_size: 1 },
    refreshToken,
    authHeaders,
  );
  const { data: mlStatus } = useApi<Phase5MLStatus>(
    analystToken ? "threat-intel/ml/status" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  if (loading && !data) return <LoadingState label="Synchronizing Command Center telemetry..." />;
  if (error && !data) return <ErrorState message={error} onRetry={refetch} />;
  if (!data) return <EmptyState message="No dashboard data available." />;

  const severityData = Object.entries(data.severity_distribution).map(([severity, count]) => ({
    severity,
    count,
  }));
  const healthColor =
    data.network_health_score >= 80
      ? "#34d399"
      : data.network_health_score >= 60
        ? "#fbbf24"
        : "#fb7185";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.24em] text-cyan-glow/80">
            SECTOR 01 / LIVE OPERATIONAL PICTURE
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-ice md:text-3xl">Command Center</h1>
          <p className="mt-1.5 text-sm text-muted">
            Unified synthetic telemetry, Isolation Forest detections, and incident posture from the live backend.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/simulation" className="btn-primary">
            <PlayCircle className="h-3.5 w-3.5" /> Simulation Control
          </Link>
          <Link href="/intelligence" className="btn-ghost">
            <BrainCircuit className="h-3.5 w-3.5" /> AI Intelligence
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Network Health"
          value={`${formatNumber(data.network_health_score, 1)}%`}
          hint={`${data.healthy_nodes} healthy · ${data.suspicious_nodes} suspicious · ${data.isolated_nodes} isolated`}
          tone={data.network_health_score >= 80 ? "emerald" : "amber"}
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <KpiCard
          label="Active Incidents"
          value={data.active_incidents}
          hint={`${data.critical_incidents} critical requiring attention`}
          tone={data.critical_incidents > 0 ? "rose" : "cyan"}
          icon={<ShieldAlert className="h-4 w-4" />}
        />
        <KpiCard
          label="ML Detections"
          value={data.total_detections}
          hint={`Model ${data.model_version} · threshold 0.35`}
          tone="violet"
          icon={<Zap className="h-4 w-4" />}
        />
        <KpiCard
          label="Telemetry Events"
          value={formatNumber(data.total_telemetry_events)}
          hint={`${data.total_nodes} synthetic assets monitored`}
          tone="cyan"
          icon={<Activity className="h-4 w-4" />}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Panel title="Threat Activity" subtitle="Hourly telemetry volume and ML detections (last 12h)" className="xl:col-span-2">
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.threat_activity} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="eventsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#22d3ee" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="detectFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#fb7185" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#fb7185" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="hour" tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltip} />
                <Area type="monotone" dataKey="events" stroke="#22d3ee" strokeWidth={2} fill="url(#eventsFill)" name="Events" />
                <Area type="monotone" dataKey="detections" stroke="#fb7185" strokeWidth={2} fill="url(#detectFill)" name="Detections" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Defense Posture" subtitle="Composite score from node risk, incidents and isolation state">
          <div className="flex flex-col items-center">
            <div className="relative flex h-40 w-40 items-center justify-center">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={[
                      { name: "Health", value: data.network_health_score },
                      { name: "Risk", value: 100 - data.network_health_score },
                    ]}
                    innerRadius={58}
                    outerRadius={72}
                    startAngle={90}
                    endAngle={-270}
                    paddingAngle={2}
                    dataKey="value"
                    stroke="none"
                  >
                    <Cell fill={healthColor} />
                    <Cell fill="#1d2c44" />
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute text-center">
                <p className="font-mono text-3xl font-semibold" style={{ color: healthColor }}>
                  {formatNumber(data.network_health_score, 0)}
                </p>
                <p className="text-[10px] uppercase tracking-widest text-muted">Health Index</p>
              </div>
            </div>
            <div className="mt-3 grid w-full grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-muted">Avg Risk</p>
                <p className="mt-1 font-mono text-sm text-amber-glow">{formatNumber(data.avg_risk_score, 1)}</p>
              </div>
              <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                <p className="text-[10px] uppercase tracking-wider text-muted">Sim Status</p>
                <p className="mt-1"><Badge value={data.simulation_status} /></p>
              </div>
            </div>
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Panel title="Severity Distribution" subtitle="Classified Isolation Forest detections">
          <div className="h-[210px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={severityData} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="severity" tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: "#7d90a9", fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltip} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} name="Detections">
                  {severityData.map((entry) => (
                    <Cell key={entry.severity} fill={SEVERITY_COLORS[entry.severity] || "#22d3ee"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          title="Recent Incidents"
          subtitle="Correlated anomalies awaiting or undergoing response"
          action={
            <Link href="/incidents" className="text-[11px] text-cyan-glow hover:underline">
              View all <ArrowUpRight className="inline h-3 w-3" />
            </Link>
          }
          bodyClassName="p-0"
        >
          {data.recent_incidents.length === 0 ? (
            <EmptyState message="No incidents recorded yet." />
          ) : (
            <div className="divide-y divide-border/40">
              {data.recent_incidents.slice(0, 5).map((inc) => (
                <Link
                  key={inc.id}
                  href={`/intelligence?incident=${inc.id}`}
                  className="flex items-start justify-between gap-3 px-5 py-3 transition hover:bg-elevated/40"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-ice">{inc.title}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-muted">
                      {inc.incident_uid} · {formatTime(inc.created_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge value={inc.severity} />
                    <Badge value={inc.status} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          title="Live Telemetry Feed"
          subtitle={connectionState === "connected" ? "Streaming via WebSocket" : "Backend REST snapshot"}
          action={
            <Link href="/telemetry" className="text-[11px] text-cyan-glow hover:underline">
              Explorer <ArrowUpRight className="inline h-3 w-3" />
            </Link>
          }
          bodyClassName="p-0"
        >
          {data.recent_events.length === 0 ? (
            <EmptyState message="No telemetry events recorded." />
          ) : (
            <div className="divide-y divide-border/40">
              {data.recent_events.slice(0, 6).map((ev) => (
                <div key={ev.event_uid} className="flex items-center justify-between gap-3 px-5 py-2.5 font-mono text-[10px]">
                  <div className="flex items-center gap-2 text-cyan-glow">
                    <Network className="h-3 w-3" />
                    <span>{ev.node_code}</span>
                  </div>
                  <span className="truncate text-muted">{ev.scenario_tag}</span>
                  <span className="text-ice/75">{formatNumber(ev.traffic_bytes, 0)} B</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link href="/network" className="panel flex items-center justify-between p-4 transition hover:border-cyan-glow/40">
          <div className="flex items-center gap-3">
            <Network className="h-5 w-5 text-cyan-glow" />
            <div>
              <p className="text-sm font-medium text-ice">Inspect Digital Twin</p>
              <p className="text-[11px] text-muted">Cytoscape topology, segmentation & reachability</p>
            </div>
          </div>
          <ArrowUpRight className="h-4 w-4 text-muted" />
        </Link>
        <Link href="/threat-intel" className="panel flex items-center justify-between p-4 transition hover:border-cyan-glow/40">
          <div className="flex items-center gap-3">
            <ShieldAlert className="h-5 w-5 text-amber-glow" />
            <div>
              <p className="text-sm font-medium text-ice">Threat Intelligence Centre</p>
              <p className="text-[11px] text-muted">
                {p5Iocs ? `${p5Iocs.pagination.total} normalized IOCs` : "IOCs, simulated enrichment & correlation"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-4 w-4 text-muted" />
        </Link>
        <Link href="/ml-explainability" className="panel flex items-center justify-between p-4 transition hover:border-cyan-glow/40">
          <div className="flex items-center gap-3">
            <Sparkles className="h-5 w-5 text-violet-glow" />
            <div>
              <p className="text-sm font-medium text-ice">ML Explainability Centre</p>
              <p className="text-[11px] text-muted">
                {mlStatus ? `${mlStatus.active_model} (${mlStatus.is_fallback ? "fallback" : "active"})` : "Calibration, risk bands & attribution"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-4 w-4 text-muted" />
        </Link>
      </div>

      <Panel
        title="Phase 5 Threat Operations Posture"
        subtitle={analystToken ? "Live metrics from /api/v1/threat-intel/effectiveness" : "Authenticate with X-Analyst-Token to load protected Phase 5 metrics"}
        action={
          !analystToken ? (
            <button type="button" onClick={() => setAuthModalOpen(true)} className="btn-primary px-3 py-1.5 text-xs">
              <KeyRound className="h-3.5 w-3.5" /> Configure Analyst Token
            </button>
          ) : (
            <Link href="/response" className="btn-ghost px-3 py-1.5 text-xs">
              Defensive Response <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          )
        }
      >
        {!analystToken || !p5Eff ? (
          <p className="text-xs text-muted">
            Phase 5 Threat Intelligence, Incident Management, ML Explainability, and Simulated Defensive Response endpoints are protected by fail-closed analyst authentication.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-5 font-mono text-xs">
            <div>
              <span className="text-[10px] text-muted">P5 INCIDENTS</span>
              <p className="mt-1 text-lg font-semibold text-ice">{p5Eff.total_incidents}</p>
            </div>
            <div>
              <span className="text-[10px] text-muted">PENDING APPROVALS</span>
              <p className="mt-1 text-lg font-semibold text-amber-glow">{p5Eff.executions_by_status.PENDING_APPROVAL ?? 0}</p>
            </div>
            <div>
              <span className="text-[10px] text-muted">SIMULATED EXECUTED</span>
              <p className="mt-1 text-lg font-semibold text-emerald-glow">{p5Eff.executions_by_status.SIMULATED_EXECUTED ?? 0}</p>
            </div>
            <div>
              <span className="text-[10px] text-muted">PIPELINE RUNS</span>
              <p className="mt-1 text-lg font-semibold text-cyan-glow">{p5Eff.pipeline_run_count ?? 0}</p>
            </div>
            <div>
              <span className="text-[10px] text-muted">AUDIT EVENTS</span>
              <p className="mt-1 text-lg font-semibold text-violet-glow">{p5Eff.audit_event_count}</p>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
