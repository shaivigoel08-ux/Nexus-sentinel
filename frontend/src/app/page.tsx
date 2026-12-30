"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import {
  Activity,
  ArrowUpRight,
  BrainCircuit,
  ChevronDown,
  ChevronUp,
  Clock,
  Network,
  PlayCircle,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { analystTokenHeader } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { ZoneExposurePanel } from "@/components/dashboard/CommandCenterCharts";
import type { TacticalGlobeMarker } from "@/components/dashboard/TacticalGlobe";
import { Badge, EmptyState, ErrorState, LoadingState, formatNumber, formatTime } from "@/components/ui";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";
import { QuantumOrbWidget } from "@/cinematic/QuantumOrbWidget";
import type {
  DashboardOverview,
  Paginated,
  Phase5EffectivenessMetrics,
  Phase5MLStatus,
  ThreatIndicator,
} from "@/types/sentinel";

const TacticalGlobe = dynamic(
  () => import("@/components/dashboard/TacticalGlobe").then((m) => m.TacticalGlobe),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[320px] items-center justify-center rounded-md bg-[#070711] font-mono text-[10px] text-[#9295B5]">
        Initializing Global Threat Map...
      </div>
    ),
  },
);

const TIME_RANGES: Array<{ label: string; hours: number }> = [
  { label: "1H", hours: 1 },
  { label: "6H", hours: 6 },
  { label: "12H", hours: 12 },
  { label: "24H", hours: 24 },
  { label: "7D", hours: 168 },
  { label: "ALL", hours: 0 },
];

const TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: "#070711",
    border: "1px solid #252A4A",
    borderRadius: "6px",
    fontSize: "11px",
    fontFamily: "var(--font-mono)",
    color: "#F3F2FF",
    padding: "6px 10px",
  },
};

function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return "—";
  if (sec < 60) return `${sec.toFixed(1)}s`;
  if (sec < 3600) return `${(sec / 60).toFixed(1)}m`;
  return `${(sec / 3600).toFixed(1)}h`;
}

function postureColor(posture: string): string {
  switch (posture) {
    case "CRITICAL":
      return "text-[#FF365F]";
    case "ELEVATED":
      return "text-[#F59E0B]";
    case "GUARDED":
      return "text-[#EAB308]";
    default:
      return "text-[#39E6FF]";
  }
}

export default function CommandCenterPage() {
  const { refreshToken, refresh, analystToken, authRequired } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const canAccessProtected = Boolean(analystToken || !authRequired);

  const [hours, setHours] = useState<number>(24);
  const [expandedIncidentId, setExpandedIncidentId] = useState<string | null>(null);

  const { data, loading, error, refetch } = useApi<DashboardOverview>(
    "dashboard/overview",
    { hours },
    refreshToken,
  );
  const { data: p5Eff } = useApi<Phase5EffectivenessMetrics>(
    canAccessProtected ? "threat-intel/effectiveness" : null,
    undefined,
    refreshToken,
    authHeaders,
  );
  const { data: p5Iocs } = useApi<Paginated<ThreatIndicator>>(
    canAccessProtected ? "threat-intel/indicators" : null,
    { page_size: 1 },
    refreshToken,
    authHeaders,
  );
  const { data: mlStatus } = useApi<Phase5MLStatus>(
    canAccessProtected ? "threat-intel/ml/status" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const activeRangeLabel = TIME_RANGES.find((r) => r.hours === hours)?.label ?? "24H";

  const incidentQueue = useMemo(() => {
    if (!data) return [];
    const items: Array<{
      id: string;
      code: string;
      category: string;
      title: string;
      severity: string;
      asset: string;
      status: string;
      timestamp: string;
      href: string;
    }> = [];

    for (const inc of data.recent_incidents ?? []) {
      items.push({
        id: `inc-${inc.incident_uid}`,
        code: inc.incident_uid,
        category: inc.threat_category ?? "security_incident",
        title: inc.title,
        severity: inc.severity,
        asset: inc.node_code,
        status: inc.status,
        timestamp: inc.updated_at ?? inc.created_at ?? "",
        href: `/intelligence?incident=${encodeURIComponent(inc.incident_uid)}`,
      });
    }
    for (const ev of data.recent_security_events ?? []) {
      if (items.length >= 6) break;
      items.push({
        id: `ev-${ev.event_uid}`,
        code: ev.entity_id || ev.event_uid,
        category: ev.channel,
        title: ev.summary,
        severity: ev.severity,
        asset: ev.node_code ?? "—",
        status: "logged",
        timestamp: ev.timestamp,
        href: ev.channel === "detection" ? "/detection" : "/audit",
      });
    }
    return items.slice(0, 6);
  }, [data]);

  const globeMarkers = useMemo<TacticalGlobeMarker[]>(() => {
    if (!data) return [];
    const markers: TacticalGlobeMarker[] = [];
    for (const inc of data.recent_incidents ?? []) {
      markers.push({ id: inc.incident_uid, label: inc.title, severity: inc.severity });
    }
    for (const n of data.top_risk_nodes ?? []) {
      if (n.status === "compromised" || n.status === "suspicious" || n.open_incidents > 0) {
        markers.push({
          id: `node-${n.code}`,
          label: `${n.code} (${n.status})`,
          severity: n.status === "compromised" ? "CRITICAL" : n.risk_score >= 60 ? "HIGH" : "MEDIUM",
        });
      }
    }
    for (const ev of data.recent_security_events ?? []) {
      if (markers.length >= 10) break;
      markers.push({ id: ev.event_uid, label: ev.summary, severity: ev.severity });
    }
    return markers.slice(0, 10);
  }, [data]);

  if (loading && !data) return <LoadingState label="Loading Command Center telemetry..." />;
  if (error && !data) return <ErrorState message={error} onRetry={refetch} />;
  if (!data) return <EmptyState message="No dashboard data available." />;

  const posture =
    data.security_posture ??
    (data.critical_incidents > 0 ? "CRITICAL" : data.active_incidents > 0 ? "ELEVATED" : "OPTIMAL");
  const exposureScore = data.threat_exposure_score ?? null;
  const automation = data.response_automation;
  const sim = data.simulation;
  const briefing = data.executive_briefing;
  const topNodes = data.top_risk_nodes ?? [];
  const zones = data.zone_exposure ?? [];
  const totalAssets = Math.max(1, data.total_nodes);
  const compromisedCount = data.compromised_nodes ?? 0;
  const suspiciousCount = data.suspicious_only_nodes ?? data.suspicious_nodes;
  const isolatedCount = data.isolated_nodes ?? 0;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      className="space-y-5 pb-3"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[#252A4A] pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#39E6FF]">
            LATVERIA TACTICAL OS · Security Operations Overview
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#F3F2FF]">
            Command Center
          </h1>
          <p className="mt-0.5 text-xs text-[#9295B5]">
            Live posture, global threat context, incident queue, and response automation across{" "}
            <span className="font-mono text-[#F3F2FF]">{data.total_nodes}</span> monitored synthetic assets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          <div className="flex items-center rounded-md border border-[#252A4A] bg-[#070711] p-0.5" role="group" aria-label="Time range filter">
            {TIME_RANGES.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={() => setHours(r.hours)}
                aria-pressed={hours === r.hours}
                className={`rounded px-2.5 py-1 font-mono text-[10px] font-semibold transition-colors ${
                  hours === r.hours
                    ? "bg-[#39E6FF]/15 text-[#39E6FF]"
                    : "text-[#9295B5] hover:text-[#F3F2FF]"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={refresh} className="btn-ghost px-2.5 py-1.5" title="Refresh telemetry">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <Link href="/simulation" className="btn-primary">
            <PlayCircle className="h-3.5 w-3.5" /> Simulation
          </Link>
          <Link href="/intelligence" className="btn-ghost">
            <BrainCircuit className="h-3.5 w-3.5" /> AI Intelligence
          </Link>
          <QuantumOrbWidget />
        </div>
      </div>

      {/* Row 1 — 4 Enterprise Metric Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link href="/incidents" className="panel group p-4 transition-colors hover:border-[#39E6FF]/40">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9295B5]">
              Active Incidents
            </span>
            <ShieldAlert className={`h-4 w-4 ${data.critical_incidents > 0 ? "text-[#FF365F]" : "text-[#39E6FF]"}`} />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-[#F3F2FF] tabular">{data.active_incidents}</span>
            <span className={`font-mono text-[10px] font-semibold ${data.critical_incidents > 0 ? "text-[#FF365F]" : "text-[#318BFF]"}`}>
              {data.critical_incidents} critical
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] text-[#9295B5]">
            {data.total_detections} detections · Window {activeRangeLabel}
          </p>
        </Link>

        <Link href="/network" className="panel group p-4 transition-colors hover:border-[#39E6FF]/40">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9295B5]">
              Assets Monitored
            </span>
            <Server className="h-4 w-4 text-[#39E6FF]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-[#F3F2FF] tabular">{data.total_nodes}</span>
            <span className="font-mono text-[10px] font-semibold text-[#318BFF]">
              {formatNumber(data.network_health_score, 1)}%
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] text-[#9295B5]">
            {data.healthy_nodes} healthy · {compromisedCount} compromised
          </p>
        </Link>

        <Link href="/analytics" className="panel group p-4 transition-colors hover:border-[#39E6FF]/40">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9295B5]">
              Overall Threat Level
            </span>
            <Activity className={`h-4 w-4 ${postureColor(posture)}`} />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className={`font-mono text-2xl font-bold tracking-wide ${postureColor(posture)}`}>
              {posture}
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] text-[#9295B5]">
            {exposureScore !== null ? `Exposure ${exposureScore.toFixed(1)}/100` : "Exposure —"}
          </p>
        </Link>

        <Link href="/response" className="panel group p-4 transition-colors hover:border-[#39E6FF]/40">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9295B5]">
              Mean Response Time
            </span>
            <Clock className="h-4 w-4 text-[#B4B7D6]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-[#F3F2FF] tabular">
              {formatDuration(data.mttd_seconds)}
            </span>
            <span className="font-mono text-[10px] text-[#39E6FF]">
              MTTR {formatDuration(data.mttr_seconds)}
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] text-[#9295B5]">
            MTTD from stored event timestamps
          </p>
        </Link>
      </div>

      {/* Row 2 — Interactive Global Threat Map + Expandable Incident Queue */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="panel flex flex-col xl:col-span-7">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Global Threat Map</h2>
              <p className="mt-0.5 text-[10px] text-[#9295B5]">
                Click any region to zoom · drag to orbit · synthetic vector placement
              </p>
            </div>
            <Link href="/network" className="font-mono text-[10px] text-[#39E6FF] hover:underline">
              Digital Twin →
            </Link>
          </div>
          <div className="h-[340px] p-2">
            <TacticalGlobe markers={globeMarkers} />
          </div>
        </section>

        <section className="panel flex flex-col xl:col-span-5">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Incident Queue</h2>
              <p className="mt-0.5 text-[10px] text-[#9295B5]">
                {data.active_incidents} active · {data.suppressed_duplicates ?? 0} duplicates suppressed
              </p>
            </div>
            <Link href="/incidents" className="font-mono text-[10px] text-[#39E6FF] hover:underline">
              View All →
            </Link>
          </div>

          <div className="max-h-[340px] flex-1 divide-y divide-[#1E223D] overflow-y-auto">
            {incidentQueue.length === 0 ? (
              <div className="flex h-48 items-center justify-center text-xs text-[#9295B5]">
                No incidents recorded in the {activeRangeLabel} window.
              </div>
            ) : (
              incidentQueue.map((item) => {
                const isOpen = expandedIncidentId === item.id;
                return (
                  <div key={item.id} className="px-4 py-3 transition-colors hover:bg-[#1A1E38]/60">
                    <button
                      type="button"
                      onClick={() => setExpandedIncidentId(isOpen ? null : item.id)}
                      className="flex w-full items-start justify-between gap-2 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge value={item.severity} />
                          <span className="font-mono text-[10px] font-semibold text-[#B4B7D6]">
                            {item.code}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs font-medium text-[#F3F2FF]">
                          {item.title}
                        </p>
                      </div>
                      <span className="shrink-0 text-[#9295B5]">
                        {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#252A4A] bg-[#070711] px-3 py-2 font-mono text-[10px] text-[#9295B5]">
                        <span>
                          Asset: <strong className="text-[#F3F2FF]">{item.asset}</strong> · Category:{" "}
                          {item.category} · {item.timestamp ? formatTime(item.timestamp) : item.status}
                        </span>
                        <Link href={item.href} className="font-semibold text-[#39E6FF] hover:underline">
                          Investigate →
                        </Link>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Row 3 — Threat Activity Timeline + Endpoint Health */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="panel p-4 xl:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="panel-title">Threat Activity Timeline · Window {activeRangeLabel}</h2>
              <p className="mt-0.5 text-[10px] text-[#9295B5]">
                Stored telemetry volume vs. security detections
              </p>
            </div>
            <div className="flex items-center gap-4 text-[10px] text-[#9295B5]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#7545FF]" /> Telemetry
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#FF365F]" /> Detections
              </span>
            </div>
          </div>
          <div className="h-[210px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.threat_activity ?? []} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="latTelemetryGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#7545FF" stopOpacity={0.38} />
                    <stop offset="95%" stopColor="#318BFF" stopOpacity={0.03} />
                  </linearGradient>
                  <linearGradient id="latDetGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#FF365F" stopOpacity={0.36} />
                    <stop offset="95%" stopColor="#D34BFF" stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 4" vertical={false} />
                <XAxis dataKey="hour" tick={{ fill: "#9295B5", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: "#9295B5", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                <Tooltip {...TOOLTIP_STYLE} />
                <Area type="monotone" dataKey="events" name="Telemetry" stroke="#39E6FF" strokeWidth={2} fill="url(#latTelemetryGrad)" />
                <Area type="monotone" dataKey="detections" name="Detections" stroke="#FF365F" strokeWidth={2} fill="url(#latDetGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="panel flex flex-col p-4 xl:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="panel-title">Endpoint Health</h2>
            <span className="font-mono text-xs font-bold text-[#39E6FF]">
              {formatNumber(data.network_health_score, 1)}%
            </span>
          </div>
          <div className="space-y-3 text-xs">
            {[
              { label: "Healthy Assets", count: data.healthy_nodes, color: "#318BFF" },
              { label: "At-Risk / Suspicious", count: suspiciousCount, color: "#F59E0B" },
              { label: "Compromised", count: compromisedCount, color: "#FF365F" },
              { label: "Isolated / Contained", count: isolatedCount, color: "#B4B7D6" },
            ].map((row) => (
              <div key={row.label}>
                <div className="mb-1 flex justify-between font-mono text-[10px]">
                  <span className="text-[#9295B5]">{row.label}</span>
                  <span className="font-semibold text-[#F3F2FF] tabular">{row.count}</span>
                </div>
                <div className="h-2 overflow-hidden rounded-sm bg-[#070711]">
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${Math.min(100, (row.count / totalAssets) * 100)}%`,
                      backgroundColor: row.color,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Row 4 — AI Briefing · SOAR Response Automation · Zone Exposure & Simulation */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="panel flex flex-col border-l-2 border-l-[#39E6FF] p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-[#39E6FF]" />
              <h2 className="panel-title">AI Executive Briefing</h2>
            </div>
            {briefing && <Badge value={briefing.posture} />}
          </div>
          {briefing ? (
            <div className="flex flex-1 flex-col">
              <p className="text-xs font-medium leading-relaxed text-[#F3F2FF]">{briefing.headline}</p>
              <ul className="mt-2.5 space-y-1.5 text-[11px] text-[#9295B5]">
                {briefing.findings.slice(0, 3).map((finding, idx) => (
                  <li key={idx} className="border-l border-[#39E6FF]/40 pl-2">
                    {finding}
                  </li>
                ))}
              </ul>
              <div className="mt-auto border-t border-[#252A4A] pt-2.5">
                {briefing.recommended_actions.slice(0, 2).map((action, idx) => (
                  <Link
                    key={idx}
                    href={action.href}
                    className="flex items-center justify-between py-1 text-[11px] text-[#F3F2FF] hover:text-[#39E6FF]"
                  >
                    <span className="truncate">
                      <strong className="mr-1.5 font-mono text-[#39E6FF]">{action.priority}</strong>
                      {action.label}
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#9295B5]" />
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#9295B5]">No executive briefing available for this window.</p>
          )}
        </section>

        <section className="panel flex flex-col p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="panel-title">Response Automation</h2>
            <Link href="/response" className="font-mono text-[10px] text-[#39E6FF] hover:underline">
              SOAR →
            </Link>
          </div>
          {automation ? (
            <div className="grid grid-cols-2 gap-2.5 font-mono text-xs tabular">
              <div className="rounded-md border border-[#252A4A] bg-[#070711] p-3">
                <span className="text-[9px] uppercase text-[#9295B5]">Playbooks Active</span>
                <p className="mt-1 text-lg font-semibold text-[#F3F2FF]">
                  {automation.playbooks_enabled}
                  <span className="text-xs font-normal text-[#9295B5]"> / {automation.playbooks_total}</span>
                </p>
              </div>
              <div className="rounded-md border border-[#252A4A] bg-[#070711] p-3">
                <span className="text-[9px] uppercase text-[#9295B5]">Pending Approval</span>
                <p className={`mt-1 text-lg font-semibold ${automation.pending_approvals > 0 ? "text-[#F59E0B]" : "text-[#318BFF]"}`}>
                  {automation.pending_approvals}
                </p>
              </div>
              <div className="rounded-md border border-[#252A4A] bg-[#070711] p-3">
                <span className="text-[9px] uppercase text-[#9295B5]">Completed</span>
                <p className="mt-1 text-lg font-semibold text-[#318BFF]">{automation.simulated_executed}</p>
              </div>
              <div className="rounded-md border border-[#252A4A] bg-[#070711] p-3">
                <span className="text-[9px] uppercase text-[#9295B5]">Failed Actions</span>
                <p className={`mt-1 text-lg font-semibold ${automation.failed_actions > 0 ? "text-[#FF365F]" : "text-[#B4B7D6]"}`}>
                  {automation.failed_actions}
                </p>
              </div>
            </div>
          ) : (
            <p className="font-mono text-xs text-[#9295B5]">
              {p5Eff ? `${p5Eff.executions_by_status.SIMULATED_EXECUTED ?? 0} executed` : "No automation records loaded."}
            </p>
          )}
        </section>

        <section className="panel flex flex-col p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="panel-title">Zone Exposure &amp; Sim</h2>
            <Badge value={sim?.status ?? data.simulation_status} />
          </div>
          <ZoneExposurePanel zones={zones} />
        </section>
      </div>

      {/* Row 5 — Priority Assets Table */}
      <section className="panel overflow-hidden">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Priority Assets Registry</h2>
            <p className="mt-0.5 text-[10px] text-[#9295B5]">Compromised and highest-risk monitored assets</p>
          </div>
          <Link href="/network" className="font-mono text-[10px] text-[#39E6FF] hover:underline">
            Registry ({data.total_nodes}) →
          </Link>
        </div>
        {topNodes.length === 0 ? (
          <EmptyState message="No elevated-risk assets reported." />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Zone</th>
                  <th>Status</th>
                  <th>Risk Score</th>
                  <th>Incidents / Detections</th>
                </tr>
              </thead>
              <tbody className="font-mono text-[11px] tabular">
                {topNodes.map((n) => (
                  <tr key={n.id}>
                    <td>
                      <Link href={`/network?search=${encodeURIComponent(n.code)}`} className="font-semibold text-[#39E6FF] hover:underline">
                        {n.code}
                      </Link>
                      <span className="block font-sans text-[10px] text-[#9295B5]">{n.name}</span>
                    </td>
                    <td className="text-[10px] uppercase text-[#9295B5]">{n.zone}</td>
                    <td><Badge value={n.status} /></td>
                    <td>
                      <div className="flex items-center gap-2">
                        <span className={n.risk_score >= 65 ? "text-[#FF365F]" : n.risk_score >= 35 ? "text-[#F59E0B]" : "text-[#318BFF]"}>
                          {n.risk_score.toFixed(1)}
                        </span>
                        <div className="hidden h-1.5 w-16 overflow-hidden rounded-sm bg-[#070711] sm:block">
                          <div
                            className="h-full"
                            style={{
                              width: `${Math.min(100, n.risk_score)}%`,
                              backgroundColor: n.risk_score >= 65 ? "#FF365F" : n.risk_score >= 35 ? "#F59E0B" : "#318BFF",
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="text-[#9295B5]">
                      <span className="text-[#FF365F]">{n.open_incidents}</span> / {n.detections}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Row 6 — Quick Module Rail */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Link href="/network" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-[#39E6FF]/45">
          <div className="flex items-center gap-2.5">
            <Network className="h-4 w-4 text-[#39E6FF]" />
            <div>
              <p className="text-xs font-semibold text-[#F3F2FF]">Digital Twin</p>
              <p className="font-mono text-[10px] text-[#9295B5]">{data.healthy_nodes} healthy · {isolatedCount} contained</p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-[#9295B5]" />
        </Link>

        <Link href="/threat-intel" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-[#39E6FF]/45">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 text-[#F59E0B]" />
            <div>
              <p className="text-xs font-semibold text-[#F3F2FF]">Threat Intelligence Centre</p>
              <p className="font-mono text-[10px] text-[#9295B5]">
                {p5Iocs ? `${p5Iocs.pagination.total} normalized IOCs` : "IOCs & correlation"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-[#9295B5]" />
        </Link>

        <Link href="/ml-explainability" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-[#39E6FF]/45">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-[#B4B7D6]" />
            <div>
              <p className="text-xs font-semibold text-[#F3F2FF]">ML Explainability Centre</p>
              <p className="font-mono text-[10px] text-[#9295B5]">
                {mlStatus ? `${mlStatus.active_model} (${mlStatus.is_fallback ? "fallback" : "active"})` : "Calibration & risk bands"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-[#9295B5]" />
        </Link>
      </div>

      <PageCinematicStrip
        title="Command Center Powers & FX"
        actions={[
          { kind: "blast", label: "Energy Blast" },
          { kind: "portal", label: "Portal Jump" },
          { kind: "constellation", label: "Constellation Map" },
          { kind: "gravity-well", label: "Gravity Well" },
          { kind: "split", label: "Reality Split" },
          { kind: "shift", label: "Multiverse Shift" },
          { kind: "experience", id: "guardian", label: "3D Guardian" },
          { kind: "shield", label: "Defense Shield" },
          { kind: "intro", label: "Replay Intro" },
        ]}
      />
    </motion.div>
  );
}
