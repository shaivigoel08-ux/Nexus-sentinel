"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BrainCircuit,
  Clock,
  KeyRound,
  Network,
  PlayCircle,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { analystTokenHeader } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { ZoneExposurePanel } from "@/components/dashboard/CommandCenterCharts";
import {
  IncidentDistributionDonut,
  MockupKpiCard,
  SecurityOverviewGauge,
  ThreatTrendsAreaChart,
} from "@/components/dashboard/CommandCenterVisuals";
import type { GlobeThreatMarker } from "@/components/dashboard/ThreatGlobe";
import { Badge, EmptyState, ErrorState, LoadingState, formatNumber, formatTime } from "@/components/ui";
import type {
  DashboardOverview,
  Paginated,
  Phase5EffectivenessMetrics,
  Phase5MLStatus,
  ThreatIndicator,
} from "@/types/sentinel";

const ThreatGlobe = dynamic(
  () => import("@/components/dashboard/ThreatGlobe").then((m) => m.ThreatGlobe),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full min-h-[250px] items-center justify-center rounded-lg bg-[#050e20]/60 font-mono text-[10px] text-[#7dd3fc]">
        Initializing threat globe...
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

function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return "—";
  if (sec < 60) return `${sec.toFixed(1)}s`;
  if (sec < 3600) return `${(sec / 60).toFixed(1)}m`;
  return `${(sec / 3600).toFixed(1)}h`;
}

function formatClock(date: Date): string {
  const datePart = date.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
  const timePart = date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return `${datePart}  |  ${timePart}`;
}

function relativeTimeLabel(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return formatTime(iso);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return formatTime(iso);
}

function securityEventHref(channel: string, eventType: string): string {
  switch ((channel || eventType).toLowerCase()) {
    case "detection":
      return "/detection";
    case "incident":
      return "/incidents";
    case "response":
      return "/response";
    case "simulation":
      return "/simulation";
    case "telemetry":
      return "/telemetry";
    case "policy":
    case "network":
      return "/network";
    case "threat_intel":
      return "/threat-intel";
    default:
      return "/audit";
  }
}

function ThreatRowIcon({ severity }: { severity: string }) {
  const sev = (severity || "").toUpperCase();
  if (sev === "CRITICAL" || sev === "HIGH") {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#f43f5e]/40 bg-[#f43f5e]/15 text-[#fb7185]">
        <AlertTriangle className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (sev === "MEDIUM") {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#fbbf24]">
        <AlertTriangle className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#22c55e]/35 bg-[#22c55e]/15 text-[#4ade80]">
      <ShieldCheck className="h-3.5 w-3.5" />
    </span>
  );
}

const CARD_CLS =
  "rounded-xl border border-[#1b3563] bg-gradient-to-br from-[#0c1a33]/95 to-[#071122]/95 shadow-[0_8px_28px_-16px_rgba(14,116,230,0.45)]";

export default function CommandCenterPage() {
  const { refreshToken, refresh, connectionState, analystToken, authRequired, setAuthModalOpen } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const canAccessProtected = Boolean(analystToken || !authRequired);

  const [hours, setHours] = useState<number>(24);
  const [clockText, setClockText] = useState<string>("");

  useEffect(() => {
    const tick = () => setClockText(formatClock(new Date()));
    const initTimer = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(id);
    };
  }, []);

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

  const recentThreatRows = useMemo(() => {
    if (!data) return [];
    const items: Array<{ id: string; title: string; severity: string; timestamp: string; href: string }> = [];

    for (const ev of data.recent_security_events ?? []) {
      items.push({
        id: `ev-${ev.event_uid}`,
        title: ev.summary,
        severity: ev.severity,
        timestamp: ev.timestamp,
        href: securityEventHref(ev.channel, ev.event_type),
      });
    }
    for (const inc of data.recent_incidents ?? []) {
      if (items.length >= 5) break;
      items.push({
        id: `inc-${inc.incident_uid}`,
        title: inc.title,
        severity: inc.severity,
        timestamp: inc.updated_at ?? inc.created_at ?? "",
        href: `/intelligence?incident=${encodeURIComponent(inc.incident_uid)}`,
      });
    }
    for (const ev of data.recent_events ?? []) {
      if (items.length >= 5) break;
      items.push({
        id: `tel-${ev.event_uid}`,
        title: `${ev.scenario_tag} on ${ev.node_code}`,
        severity: ev.scenario_tag === "normal" ? "LOW" : "MEDIUM",
        timestamp: ev.timestamp,
        href: `/telemetry?node_code=${encodeURIComponent(ev.node_code)}`,
      });
    }
    return items.slice(0, 5);
  }, [data]);

  const globeMarkers = useMemo<GlobeThreatMarker[]>(() => {
    if (!data) return [];
    const markers: GlobeThreatMarker[] = [];
    for (const inc of data.recent_incidents ?? []) {
      markers.push({
        id: inc.incident_uid,
        label: inc.title,
        severity: inc.severity,
      });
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
      markers.push({
        id: ev.event_uid,
        label: ev.summary,
        severity: ev.severity,
      });
    }
    return markers.slice(0, 10);
  }, [data]);

  if (loading && !data) return <LoadingState label="Synchronizing Command Center telemetry..." />;
  if (error && !data) return <ErrorState message={error} onRetry={refetch} />;
  if (!data) return <EmptyState message="No dashboard data available." />;

  const posture =
    data.security_posture ??
    (data.critical_incidents > 0 ? "CRITICAL" : data.active_incidents > 0 ? "ELEVATED" : "OPTIMAL");
  const exposureScore = data.threat_exposure_score ?? null;
  const exposureBreakdown = data.exposure_breakdown;
  const automation = data.response_automation;
  const sim = data.simulation;
  const briefing = data.executive_briefing;
  const topNodes = data.top_risk_nodes ?? [];
  const zones = data.zone_exposure ?? [];
  const totalOpenOrAllAlerts = data.total_detections;
  const hasCritical = data.critical_incidents > 0;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      className="space-y-4 pb-2"
    >
      {/* Mockup Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2 font-mono text-[10px]">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 ${
                connectionState === "connected"
                  ? "border-[#22c55e]/35 bg-[#22c55e]/10 text-[#4ade80]"
                  : "border-[#f59e0b]/35 bg-[#f59e0b]/10 text-[#fbbf24]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connectionState === "connected" ? "bg-[#22c55e]" : "bg-[#f59e0b]"
                }`}
              />
              {connectionState === "connected" ? "System Online" : "Syncing Telemetry"}
            </span>
            <span className="text-[#7c94b8]">
              {data.total_nodes} assets · {data.model_version ?? "2.0.0-ts"} · synthetic sandbox
            </span>
          </div>
          <h1 className="text-[26px] font-bold tracking-tight text-white md:text-[30px]">
            Command Center
          </h1>
          <p className="mt-0.5 text-xs text-[#8ea7ca]">
            Real-time overview of your cybersecurity environment
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
          {clockText && (
            <span className="rounded-lg border border-[#1b3563] bg-[#081224]/90 px-3 py-1.5 font-mono text-[11px] text-[#cbd5e1] tabular">
              {clockText}
            </span>
          )}
          <div
            className="flex items-center rounded-lg border border-[#1b3563] bg-[#071122]/90 p-0.5"
            role="group"
            aria-label="Time range filter"
          >
            {TIME_RANGES.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={() => setHours(r.hours)}
                aria-pressed={hours === r.hours}
                className={`rounded-md px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
                  hours === r.hours
                    ? "bg-[#2f80ed]/25 text-[#7dd3fc] shadow-[inset_0_0_0_1px_rgba(56,189,248,0.45)]"
                    : "text-[#8ea7ca] hover:text-white"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={refresh}
            className="rounded-lg border border-[#1b3563] bg-[#081224]/90 p-1.5 text-[#9fb3d1] transition-colors hover:border-[#2f80ed] hover:text-white"
            title="Refresh all telemetry"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Row 1 — 4 Mockup KPI Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <MockupKpiCard
          label="Security Posture"
          value={`${formatNumber(data.network_health_score, 1)}%`}
          meta={`Window ${activeRangeLabel}`}
          metaTone={data.network_health_score >= 80 ? "emerald" : data.network_health_score >= 60 ? "amber" : "rose"}
          icon={<Shield className="h-5 w-5 text-[#22c55e]" />}
          iconBg="border-[#22c55e]/35 bg-[#22c55e]/12"
          href="/analytics"
        />
        <MockupKpiCard
          label="Active Incidents"
          value={data.active_incidents}
          meta={`${data.critical_incidents} critical`}
          metaTone={hasCritical ? "rose" : "emerald"}
          icon={<ShieldAlert className="h-5 w-5 text-[#38bdf8]" />}
          iconBg="border-[#38bdf8]/35 bg-[#2563eb]/18"
          href="/incidents"
        />
        <MockupKpiCard
          label="Threats Today"
          value={totalOpenOrAllAlerts}
          meta={`${data.suppressed_duplicates ?? 0} suppressed`}
          metaTone="amber"
          icon={<AlertTriangle className="h-5 w-5 text-[#f59e0b]" />}
          iconBg="border-[#f59e0b]/35 bg-[#f59e0b]/12"
          href="/detection"
        />
        <MockupKpiCard
          label="Response Time"
          value={formatDuration(data.mttd_seconds)}
          meta={`MTTR ${formatDuration(data.mttr_seconds)}`}
          metaTone="cyan"
          icon={<Clock className="h-5 w-5 text-[#38bdf8]" />}
          iconBg="border-[#38bdf8]/35 bg-[#0284c7]/18"
          href="/response"
        />
      </div>

      {/* Row 2 — 3-Column Bento Hero (Globe · Recent Threats · Security Overview Gauge) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section
          className={`${CARD_CLS} relative flex min-h-[285px] flex-col overflow-hidden p-3 xl:col-span-5`}
        >
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-32 opacity-60"
            style={{
              background:
                "radial-gradient(ellipse at 50% 95%, rgba(47, 128, 237, 0.32), rgba(5, 10, 20, 0) 70%)",
            }}
          />
          <div className="relative z-10 flex items-center justify-between px-1 pb-1">
            <div>
              <h2 className="text-xs font-semibold text-white">Global Threat Sphere</h2>
              <p className="font-mono text-[10px] text-[#7c94b8]">
                Live sandbox vectors · {data.total_nodes} assets monitored
              </p>
            </div>
            <Link
              href="/network"
              className="rounded-md border border-[#1e4a8c]/70 bg-[#0d1f3d]/80 px-2 py-1 font-mono text-[10px] text-[#7dd3fc] transition-colors hover:border-[#38bdf8] hover:text-white"
            >
              3D Twin →
            </Link>
          </div>
          <div className="relative z-10 flex-1">
            <ThreatGlobe markers={globeMarkers} />
          </div>
        </section>

        <section className={`${CARD_CLS} flex flex-col p-4 xl:col-span-4`}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Recent Threats</h2>
            <Link href="/detection" className="font-mono text-[11px] font-medium text-[#38bdf8] hover:underline">
              View All →
            </Link>
          </div>
          {recentThreatRows.length > 0 ? (
            <div className="flex flex-1 flex-col justify-between divide-y divide-[#162b52]/80">
              {recentThreatRows.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="flex items-center gap-3 rounded-lg px-1.5 py-2 transition-colors hover:bg-[#132544]/60"
                >
                  <ThreatRowIcon severity={item.severity} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-[#e8eef7]">{item.title}</p>
                    <p className="font-mono text-[9px] uppercase text-[#7c94b8]">{item.severity}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[#8ea7ca] tabular">
                    {item.timestamp ? relativeTimeLabel(item.timestamp) : "—"}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-[#1b3563] px-4 py-8 text-center font-mono text-[11px] text-[#7c94b8]">
              No threats recorded in the {activeRangeLabel} window.
            </div>
          )}
        </section>

        <section className={`${CARD_CLS} flex flex-col p-4 xl:col-span-3`}>
          <div className="mb-1 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Security Overview</h2>
            <Badge value={posture} />
          </div>
          <div className="flex flex-1 items-center justify-center">
            <SecurityOverviewGauge
              score={data.network_health_score}
              postureLabel={posture}
              exposureScore={exposureScore}
            />
          </div>
        </section>
      </div>

      {/* Row 3 — 2-Column Analytics (Threat Trends + Incident Distribution) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <ThreatTrendsAreaChart
            data={data.threat_activity ?? []}
            windowLabel={activeRangeLabel}
          />
        </div>
        <div className="xl:col-span-4">
          <IncidentDistributionDonut
            distribution={data.severity_distribution}
            totalActive={data.active_incidents}
          />
        </div>
      </div>

      {/* Secondary Live Operational Intelligence Section (below the fold) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className={`${CARD_CLS} flex flex-col border-l-2 border-l-[#38bdf8] p-4`}>
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-[#38bdf8]" />
              <div>
                <h2 className="text-sm font-semibold text-white">AI Executive Briefing</h2>
                <p className="font-mono text-[9px] text-[#7c94b8]">Live state synthesis</p>
              </div>
            </div>
            {briefing && <Badge value={briefing.posture} />}
          </div>
          {briefing ? (
            <div className="flex flex-1 flex-col">
              <p className="text-xs font-medium leading-relaxed text-[#e8eef7]">{briefing.headline}</p>
              <ul className="mt-2.5 space-y-1.5 text-[10px] leading-relaxed text-[#9fb3d1]">
                {briefing.findings.slice(0, 3).map((finding, index) => (
                  <li key={index} className="border-l border-[#38bdf8]/45 pl-2">
                    {finding}
                  </li>
                ))}
              </ul>
              <div className="mt-auto border-t border-[#162b52] pt-2.5">
                {briefing.recommended_actions.slice(0, 2).map((action, index) => (
                  <Link
                    key={index}
                    href={action.href}
                    className="flex items-center justify-between gap-2 py-1 text-[10px] text-[#cbd5e1] hover:text-[#7dd3fc]"
                  >
                    <span className="truncate">
                      <span
                        className={`mr-1.5 font-mono font-bold ${
                          action.priority === "P1"
                            ? "text-[#fb7185]"
                            : action.priority === "P2"
                              ? "text-[#fbbf24]"
                              : "text-[#38bdf8]"
                        }`}
                      >
                        {action.priority}
                      </span>
                      {action.label}
                    </span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 text-[#7c94b8]" />
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#7c94b8]">No executive briefing available for this window.</p>
          )}
        </section>

        <section className={`${CARD_CLS} flex flex-col p-4`}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Response Automation (SOAR)</h2>
            <Link href="/response" className="font-mono text-[10px] text-[#38bdf8] hover:underline">
              Console →
            </Link>
          </div>
          <div className="flex flex-1 flex-col justify-between">
            {automation ? (
              <div className="grid grid-cols-2 gap-2.5 font-mono text-xs tabular">
                <div className="rounded-lg border border-[#162b52] bg-[#071122]/80 p-2.5">
                  <span className="text-[9px] uppercase text-[#7c94b8]">Playbooks Active</span>
                  <p className="mt-1 text-lg font-semibold text-white">
                    {automation.playbooks_enabled}
                    <span className="text-xs font-normal text-[#7c94b8]"> / {automation.playbooks_total}</span>
                  </p>
                </div>
                <div className="rounded-lg border border-[#162b52] bg-[#071122]/80 p-2.5">
                  <span className="text-[9px] uppercase text-[#7c94b8]">Pending Approval</span>
                  <p
                    className={`mt-1 text-lg font-semibold ${
                      automation.pending_approvals > 0 ? "text-[#fbbf24]" : "text-[#4ade80]"
                    }`}
                  >
                    {automation.pending_approvals}
                  </p>
                </div>
                <div className="rounded-lg border border-[#162b52] bg-[#071122]/80 p-2.5">
                  <span className="text-[9px] uppercase text-[#7c94b8]">Verified Executed</span>
                  <p className="mt-1 text-lg font-semibold text-[#4ade80]">{automation.simulated_executed}</p>
                </div>
                <div className="rounded-lg border border-[#162b52] bg-[#071122]/80 p-2.5">
                  <span className="text-[9px] uppercase text-[#7c94b8]">Active Controls</span>
                  <p className="mt-1 text-lg font-semibold text-[#38bdf8]">{automation.active_controls}</p>
                </div>
              </div>
            ) : (
              <p className="font-mono text-xs text-[#7c94b8]">
                {p5Eff
                  ? `${p5Eff.executions_by_status.SIMULATED_EXECUTED ?? 0} executed · ${p5Eff.executions_by_status.PENDING_APPROVAL ?? 0} pending`
                  : "No automation data loaded."}
              </p>
            )}
            <div className="mt-3 flex items-center justify-between border-t border-[#162b52] pt-2.5 font-mono text-[10px] text-[#7c94b8]">
              <span>
                {automation
                  ? `${automation.failed_actions} failed · ${automation.rolled_back_actions} rolled back`
                  : "Simulated only"}
              </span>
              {authRequired && !analystToken && (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="text-[#fbbf24] hover:underline"
                >
                  <KeyRound className="mr-1 inline h-3 w-3" /> Auth
                </button>
              )}
            </div>
          </div>
        </section>

        <section className={`${CARD_CLS} flex flex-col p-4`}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Simulation Engine Status</h2>
            <Link href="/simulation" className="font-mono text-[10px] text-[#38bdf8] hover:underline">
              Controls →
            </Link>
          </div>
          <div className="flex flex-1 flex-col justify-between font-mono text-xs tabular">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-[#7c94b8]">Runtime State</span>
                <Badge value={sim?.status ?? data.simulation_status} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-[#7c94b8]">Active Scenario</span>
                <span className="max-w-[180px] truncate text-white">
                  {sim?.scenario ?? data.simulation_scenario ?? "normal"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-[#7c94b8]">Session UID</span>
                <span className="text-[#38bdf8]">{sim?.session_uid ?? "—"}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1.5">
                <div className="rounded-lg border border-[#162b52] bg-[#071122]/80 p-2 text-center">
                  <span className="block text-[9px] text-[#7c94b8]">TICKS</span>
                  <span className="text-sm font-semibold text-white">{sim?.tick_count ?? 0}</span>
                </div>
                <div className="rounded-lg border border-[#162b52] bg-[#071122]/80 p-2 text-center">
                  <span className="block text-[9px] text-[#7c94b8]">SPEED</span>
                  <span className="text-sm font-semibold text-[#38bdf8]">{sim?.speed_multiplier ?? 1}x</span>
                </div>
                <div className="rounded-lg border border-[#162b52] bg-[#071122]/80 p-2 text-center">
                  <span className="block text-[9px] text-[#7c94b8]">ALERTS</span>
                  <span className="text-sm font-semibold text-[#fbbf24]">{sim?.detections_created ?? 0}</span>
                </div>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-[#162b52] pt-2.5">
              <span className="truncate text-[10px] text-[#7c94b8]">
                {sim?.active_stage ? `Stage: ${sim.active_stage}` : "Isolated synthetic sandbox"}
              </span>
              <Link href="/simulation" className="inline-flex items-center gap-1 text-[10px] text-[#7dd3fc] hover:underline">
                <PlayCircle className="h-3 w-3" /> Launch
              </Link>
            </div>
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className={`${CARD_CLS} p-4 xl:col-span-4`}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Exposure &amp; Zone Risk</h2>
            <Activity className="h-3.5 w-3.5 text-[#38bdf8]" />
          </div>
          {exposureBreakdown && (
            <div className="mb-3 grid grid-cols-2 gap-1.5 font-mono text-[10px] tabular">
              <div className="flex justify-between rounded-lg border border-[#162b52] bg-[#071122]/80 px-2.5 py-1.5">
                <span className="text-[#7c94b8]">Surface</span>
                <span className="text-white">{exposureBreakdown.attack_surface}</span>
              </div>
              <div className="flex justify-between rounded-lg border border-[#162b52] bg-[#071122]/80 px-2.5 py-1.5">
                <span className="text-[#7c94b8]">Compromise</span>
                <span className="text-[#fb7185]">{exposureBreakdown.compromised_assets}</span>
              </div>
              <div className="flex justify-between rounded-lg border border-[#162b52] bg-[#071122]/80 px-2.5 py-1.5">
                <span className="text-[#7c94b8]">Incidents</span>
                <span className="text-[#fbbf24]">{exposureBreakdown.active_incidents}</span>
              </div>
              <div className="flex justify-between rounded-lg border border-[#162b52] bg-[#071122]/80 px-2.5 py-1.5">
                <span className="text-[#7c94b8]">Policy / alerts</span>
                <span className="text-[#38bdf8]">
                  {(exposureBreakdown.policy_violations + exposureBreakdown.open_alerts).toFixed(1)}
                </span>
              </div>
            </div>
          )}
          <ZoneExposurePanel zones={zones} />
        </section>

        <section className={`${CARD_CLS} overflow-hidden p-4 xl:col-span-8`}>
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Compromised &amp; High-Risk Assets</h2>
              <p className="font-mono text-[10px] text-[#7c94b8]">Live asset posture across monitored zones</p>
            </div>
            <Link href="/network" className="font-mono text-[10px] text-[#38bdf8] hover:underline">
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
                    <th>Risk</th>
                    <th>Inc / Det</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-[11px] tabular">
                  {topNodes.map((n) => (
                    <tr key={n.id}>
                      <td>
                        <Link
                          href={`/network?search=${encodeURIComponent(n.code)}`}
                          className="font-semibold text-[#38bdf8] hover:underline"
                        >
                          {n.code}
                        </Link>
                        <span className="block font-sans text-[10px] text-[#7c94b8]">{n.name}</span>
                      </td>
                      <td className="text-[10px] uppercase text-[#8ea7ca]">{n.zone}</td>
                      <td>
                        <Badge value={n.status} />
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <span
                            className={
                              n.risk_score >= 65
                                ? "text-[#fb7185]"
                                : n.risk_score >= 35
                                  ? "text-[#fbbf24]"
                                  : "text-[#4ade80]"
                            }
                          >
                            {n.risk_score.toFixed(1)}
                          </span>
                          <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-[#071122] sm:block">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, n.risk_score)}%`,
                                backgroundColor:
                                  n.risk_score >= 65 ? "#f43f5e" : n.risk_score >= 35 ? "#f59e0b" : "#22c55e",
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="text-[#8ea7ca]">
                        <span className="text-[#fb7185]">{n.open_incidents}</span> / {n.detections}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Bottom Compact Module Rail */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Link
          href="/network"
          className={`${CARD_CLS} flex items-center justify-between px-4 py-3 transition-colors hover:border-[#2f80ed]/80`}
        >
          <div className="flex items-center gap-2.5">
            <Network className="h-4 w-4 text-[#38bdf8]" />
            <div>
              <p className="text-xs font-semibold text-white">Digital Twin</p>
              <p className="font-mono text-[10px] text-[#7c94b8]">
                {data.healthy_nodes} healthy · {data.isolated_nodes} contained
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-[#7c94b8]" />
        </Link>

        <Link
          href="/threat-intel"
          className={`${CARD_CLS} flex items-center justify-between px-4 py-3 transition-colors hover:border-[#2f80ed]/80`}
        >
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 text-[#fbbf24]" />
            <div>
              <p className="text-xs font-semibold text-white">Threat Intelligence Centre</p>
              <p className="font-mono text-[10px] text-[#7c94b8]">
                {p5Iocs ? `${p5Iocs.pagination.total} normalized IOCs` : "IOCs & correlation"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-[#7c94b8]" />
        </Link>

        <Link
          href="/ml-explainability"
          className={`${CARD_CLS} flex items-center justify-between px-4 py-3 transition-colors hover:border-[#2f80ed]/80`}
        >
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-[#a78bfa]" />
            <div>
              <p className="text-xs font-semibold text-white">ML Explainability Centre</p>
              <p className="font-mono text-[10px] text-[#7c94b8]">
                {mlStatus
                  ? `${mlStatus.active_model} (${mlStatus.is_fallback ? "fallback" : "active"})`
                  : "Calibration & risk bands"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-[#7c94b8]" />
        </Link>
      </div>
    </motion.div>
  );
}
