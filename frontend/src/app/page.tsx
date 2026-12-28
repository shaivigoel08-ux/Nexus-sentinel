"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import {
  ArrowUpRight,
  KeyRound,
  Network,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { analystTokenHeader } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { ZoneExposurePanel } from "@/components/dashboard/CommandCenterCharts";
import {
  OrbitalBriefingDiagram,
  RiskMatrixRows,
  TacticalBarTimeline,
  TargetOperationCallout,
} from "@/components/dashboard/TacticalHudWidgets";
import type { TacticalGlobeMarker } from "@/components/dashboard/TacticalGlobe";
import { Badge, EmptyState, ErrorState, LoadingState, formatNumber, formatTime } from "@/components/ui";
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
      <div className="flex h-full min-h-[300px] items-center justify-center font-mono text-[10px] uppercase tracking-[0.14em] text-[#8a8a8a]">
        Initializing wireframe globe...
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

export default function CommandCenterPage() {
  const {
    refreshToken,
    refresh,
    connectionState,
    analystToken,
    analystActor,
    authRequired,
    setAuthModalOpen,
  } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const canAccessProtected = Boolean(analystToken || !authRequired);

  const [hours, setHours] = useState<number>(24);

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

  const operationsList = useMemo(() => {
    if (!data) return [];
    const items: Array<{
      id: string;
      code: string;
      summary: string;
      severity: string;
      timestamp: string;
      detailsHref: string;
      actionHref: string;
      actionLabel: string;
    }> = [];

    for (const inc of data.recent_incidents ?? []) {
      items.push({
        id: `inc-${inc.incident_uid}`,
        code: inc.incident_uid,
        summary: inc.title,
        severity: inc.severity,
        timestamp: inc.updated_at ?? inc.created_at ?? "",
        detailsHref: "/incidents",
        actionHref: `/intelligence?incident=${encodeURIComponent(inc.incident_uid)}`,
        actionLabel: "Investigate »",
      });
    }
    for (const ev of data.recent_security_events ?? []) {
      items.push({
        id: `ev-${ev.event_uid}`,
        code: ev.entity_id || ev.event_uid,
        summary: ev.summary,
        severity: ev.severity,
        timestamp: ev.timestamp,
        detailsHref: securityEventHref(ev.channel, ev.event_type),
        actionHref: "/detection",
        actionLabel: "Inspect »",
      });
    }
    for (const ev of data.recent_events ?? []) {
      if (items.length >= 8) break;
      items.push({
        id: `tel-${ev.event_uid}`,
        code: ev.node_code,
        summary: `${ev.scenario_tag} telemetry on ${ev.node_code}`,
        severity: ev.scenario_tag === "normal" ? "LOW" : "MEDIUM",
        timestamp: ev.timestamp,
        detailsHref: `/telemetry?node_code=${encodeURIComponent(ev.node_code)}`,
        actionHref: `/network?search=${encodeURIComponent(ev.node_code)}`,
        actionLabel: "Trace »",
      });
    }
    return items.slice(0, 8);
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

  if (loading && !data) return <LoadingState label="Initializing tactical HUD..." />;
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

  const primaryTarget = topNodes[0];
  const secondaryTarget = operationsList[0];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      className="space-y-4 pb-2"
    >
      {/* Main Tactical 3-Column HUD Shell */}
      <div className="hud-frame grid grid-cols-1 divide-y divide-[#242424] xl:grid-cols-[268px_minmax(0,1fr)_292px] xl:divide-x xl:divide-y-0">
        <span className="hud-bracket-tl" />
        <span className="hud-bracket-tr" />
        <span className="hud-bracket-bl" />
        <span className="hud-bracket-br" />

        {/* LEFT RAIL — Dossier · Activity Matrix · Brief Announcement */}
        <aside className="flex flex-col divide-y divide-[#242424] bg-[#0a0a0a]/95">
          {/* Operator / System Dossier */}
          <div className="p-4">
            <h1 className="text-[15px] font-semibold tracking-tight text-white">Command Center</h1>
            <p className="mt-0.5 text-[10px] text-[#8a8a8a]">
              Detailed dossier of monitored environment
            </p>

            <div className="mt-3 flex items-start gap-3">
              <div className="relative flex h-[62px] w-[62px] shrink-0 items-center justify-center border border-[#333333] bg-[#050505]">
                <span className="hud-bracket-tl !h-2 !w-2 !border-t !border-l" />
                <span className="hud-bracket-tr !h-2 !w-2 !border-t !border-r" />
                <span className="hud-bracket-bl !h-2 !w-2 !border-b !border-l" />
                <span className="hud-bracket-br !h-2 !w-2 !border-b !border-r" />
                <Shield className="h-7 w-7 text-[#d4d4d4]" strokeWidth={1.4} />
              </div>
              <div className="min-w-0 flex-1 space-y-1 font-mono text-[9px] text-[#9a9a9a]">
                <p className="truncate text-[10px] font-bold tracking-[0.1em] text-white">
                  {analystActor || "SOC-OPERATOR"}
                </p>
                <p>
                  » POSTURE : <span className={posture === "CRITICAL" || posture === "ELEVATED" ? "text-[#cf4a3a]" : "text-white"}>{posture}</span>
                </p>
                <p>
                  » HEALTH  : <span className="text-white">{formatNumber(data.network_health_score, 1)}%</span>
                </p>
                <p>
                  » STREAM  : <span className={connectionState === "connected" ? "text-[#b7cfb9]" : "text-[#c98b4b]"}>{connectionState === "connected" ? "LIVE" : "SYNC"}</span>
                </p>
              </div>
            </div>
          </div>

          {/* Agent / Environment Activity & Risk Matrix */}
          <div className="p-4">
            <h2 className="text-[12px] font-semibold text-white">Environment Activity</h2>
            <div className="mt-2.5 grid grid-cols-3 gap-2 font-mono">
              <div>
                <p className="text-[9px] text-[#8a8a8a]">Detections</p>
                <p className="mt-0.5 text-xl font-bold text-white tabular">{data.total_detections}</p>
              </div>
              <div>
                <p className="text-[9px] text-[#8a8a8a]">Healthy</p>
                <p className="mt-0.5 text-xl font-bold text-white tabular">{data.healthy_nodes}</p>
              </div>
              <div>
                <p className="text-[9px] text-[#8a8a8a]">Incidents</p>
                <p className={`mt-0.5 text-xl font-bold tabular ${data.active_incidents > 0 ? "text-[#cf4a3a]" : "text-white"}`}>
                  {data.active_incidents}
                </p>
              </div>
            </div>

            <div className="mt-3">
              <RiskMatrixRows distribution={data.severity_distribution} />
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-[#1e1e1e] pt-2.5 font-mono text-[9px] text-[#9a9a9a]">
              <span>
                MTTD <strong className="text-white">{formatDuration(data.mttd_seconds)}</strong>
              </span>
              <span>MTTR {formatDuration(data.mttr_seconds)}</span>
            </div>
          </div>

          {/* Brief Announcement (AI Executive Briefing) */}
          <div className="flex flex-1 flex-col p-4">
            <h2 className="text-[12px] font-semibold text-white">Brief Announcement..</h2>
            <OrbitalBriefingDiagram
              exposureScore={exposureScore}
              healthScore={data.network_health_score}
              assets={data.total_nodes}
              alerts={data.open_alerts ?? 0}
            />
            {briefing ? (
              <p className="mt-2.5 text-[10px] leading-relaxed text-[#b5b5b5]">
                {briefing.headline}
              </p>
            ) : (
              <p className="mt-2.5 text-[10px] text-[#7a7a7a]">
                No executive briefing available for this window.
              </p>
            )}
          </div>
        </aside>

        {/* CENTER VIEWPORT — Wireframe Globe · Target Callouts · Stepped Timeline */}
        <section className="relative flex min-h-[480px] flex-col justify-between p-4">
          {/* Top Bar inside center viewport: Bracketed Time-Range Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono text-[9px] uppercase tracking-[0.14em] text-[#8a8a8a]">
              Tactical Overview ·{" "}
              <span className="text-[#cf4a3a]">
                {exposureScore !== null ? `Exposure ${exposureScore.toFixed(1)}/100` : "Exposure —"}
              </span>
              <span className="ml-2 text-[#666666]">Window {activeRangeLabel}</span>
            </div>

            <div className="flex items-center gap-1" role="group" aria-label="Time range filter">
              {TIME_RANGES.map((r) => {
                const active = hours === r.hours;
                return (
                  <button
                    key={r.label}
                    type="button"
                    onClick={() => setHours(r.hours)}
                    aria-pressed={active}
                    className={`relative px-2 py-1 font-mono text-[10px] font-medium transition-colors ${
                      active
                        ? "border-x border-[#cf4a3a] bg-[#161616] text-white"
                        : "border border-[#262626] bg-[#0a0a0a] text-[#8a8a8a] hover:text-white"
                    }`}
                  >
                    {r.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={refresh}
                className="ml-1 border border-[#262626] bg-[#0a0a0a] p-1 text-[#8a8a8a] hover:border-[#555555] hover:text-white"
                title="Refresh all telemetry"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Centerpiece Globe + Two Live Target Operation Callouts */}
          <div className="relative my-2 grid flex-1 grid-cols-1 items-center gap-3 md:grid-cols-[200px_minmax(0,1fr)_200px]">
            <div className="order-2 md:order-1">
              {primaryTarget ? (
                <TargetOperationCallout
                  kicker="Target Operation ..."
                  title={primaryTarget.code}
                  detail={`${primaryTarget.name} (${primaryTarget.zone}) status is ${primaryTarget.status} with risk ${primaryTarget.risk_score.toFixed(1)} and ${primaryTarget.open_incidents} open incident(s).`}
                  href={`/network?search=${encodeURIComponent(primaryTarget.code)}`}
                  region="usa"
                />
              ) : (
                <TargetOperationCallout
                  kicker="Target Operation ..."
                  title="NOMINAL"
                  detail={`All ${data.total_nodes} monitored sandbox assets are currently within nominal thresholds.`}
                  href="/network"
                  region="usa"
                />
              )}
            </div>

            <div className="order-1 h-[310px] md:order-2 md:h-[340px]">
              <TacticalGlobe markers={globeMarkers} />
            </div>

            <div className="order-3 md:text-right">
              {secondaryTarget ? (
                <TargetOperationCallout
                  kicker="Target Operation"
                  title={secondaryTarget.code}
                  detail={`${secondaryTarget.summary} (${secondaryTarget.severity}).`}
                  href={secondaryTarget.actionHref}
                  region="africa"
                  align="right"
                />
              ) : (
                <TargetOperationCallout
                  kicker="Target Operation"
                  title="STANDBY"
                  detail="No active incident vector in the selected window."
                  href="/simulation"
                  region="africa"
                  align="right"
                />
              )}
            </div>
          </div>

          {/* Bottom Monochrome Bar Timeline */}
          <TacticalBarTimeline
            data={data.threat_activity ?? []}
            windowLabel={activeRangeLabel}
          />
        </section>

        {/* RIGHT RAIL — Operations List (N) */}
        <aside className="flex flex-col bg-[#0a0a0a]/95">
          <div className="border-b border-[#242424] px-4 py-3">
            <h2 className="text-[13px] font-semibold text-white">
              Operations List ({data.active_incidents || operationsList.length})
            </h2>
            <p className="mt-0.5 font-mono text-[9px] text-[#8a8a8a]">
              {data.total_detections} detections · {data.suppressed_duplicates ?? 0} suppressed ({activeRangeLabel})
            </p>
          </div>

          <div className="flex-1 divide-y divide-[#1e1e1e] overflow-y-auto px-3 py-1 lg:max-h-[540px]">
            {operationsList.length === 0 ? (
              <div className="py-12 text-center font-mono text-[10px] text-[#7a7a7a]">
                No operations recorded in {activeRangeLabel}.
              </div>
            ) : (
              operationsList.map((op) => (
                <div key={op.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[9px] font-semibold text-[#d4d4d4]">
                      Operation Code: <span className="text-[#cf4a3a]">{op.code}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[8px] uppercase text-[#737373]">
                      {op.timestamp ? formatTime(op.timestamp) : op.severity}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 font-mono text-[10px] leading-snug text-[#a3a3a3]">
                    {op.summary}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <Link
                      href={op.detailsHref}
                      className="inline-flex h-6 items-center border border-[#383838] bg-[#121212] px-2.5 font-mono text-[9px] text-[#e5e5e5] transition-colors hover:border-[#666666]"
                    >
                      Details
                    </Link>
                    <Link
                      href={op.actionHref}
                      className="inline-flex h-6 flex-1 items-center justify-center border border-[#cf4a3a]/45 bg-[#1b1110] px-2 font-mono text-[9px] text-[#e3a098] transition-colors hover:border-[#cf4a3a] hover:bg-[#cf4a3a]/20 hover:text-white"
                    >
                      {op.actionLabel}
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>

      {/* Secondary Live Tactical Strips (below the fold) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="panel p-4">
          <div className="mb-2.5 flex items-center justify-between border-b border-border pb-2">
            <h2 className="panel-title">Zone Exposure Matrix</h2>
            <Link href="/network" className="font-mono text-[9px] uppercase text-[#cf4a3a] hover:underline">
              3D Twin »
            </Link>
          </div>
          {exposureBreakdown && (
            <div className="mb-3 grid grid-cols-2 gap-1.5 font-mono text-[10px] tabular">
              <div className="flex justify-between border border-border bg-void px-2 py-1">
                <span className="text-muted">Surface</span>
                <span className="text-white">{exposureBreakdown.attack_surface}</span>
              </div>
              <div className="flex justify-between border border-border bg-void px-2 py-1">
                <span className="text-muted">Compromise</span>
                <span className="text-[#cf4a3a]">{exposureBreakdown.compromised_assets}</span>
              </div>
              <div className="flex justify-between border border-border bg-void px-2 py-1">
                <span className="text-muted">Incidents</span>
                <span className="text-white">{exposureBreakdown.active_incidents}</span>
              </div>
              <div className="flex justify-between border border-border bg-void px-2 py-1">
                <span className="text-muted">Policy/Alerts</span>
                <span className="text-muted">
                  {(exposureBreakdown.policy_violations + exposureBreakdown.open_alerts).toFixed(1)}
                </span>
              </div>
            </div>
          )}
          <ZoneExposurePanel zones={zones} />
        </section>

        <section className="panel flex flex-col p-4">
          <div className="mb-2.5 flex items-center justify-between border-b border-border pb-2">
            <h2 className="panel-title">Response Automation (SOAR)</h2>
            <Link href="/response" className="font-mono text-[9px] uppercase text-[#cf4a3a] hover:underline">
              Console »
            </Link>
          </div>
          <div className="flex flex-1 flex-col justify-between">
            {automation ? (
              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular">
                <div className="border border-border bg-void p-2.5">
                  <span className="text-[9px] uppercase text-muted">Playbooks Active</span>
                  <p className="mt-1 text-lg font-semibold text-white">
                    {automation.playbooks_enabled}
                    <span className="text-xs font-normal text-muted"> / {automation.playbooks_total}</span>
                  </p>
                </div>
                <div className="border border-border bg-void p-2.5">
                  <span className="text-[9px] uppercase text-muted">Pending Approval</span>
                  <p className={`mt-1 text-lg font-semibold ${automation.pending_approvals > 0 ? "text-[#cf4a3a]" : "text-white"}`}>
                    {automation.pending_approvals}
                  </p>
                </div>
                <div className="border border-border bg-void p-2.5">
                  <span className="text-[9px] uppercase text-muted">Verified Executed</span>
                  <p className="mt-1 text-lg font-semibold text-white">{automation.simulated_executed}</p>
                </div>
                <div className="border border-border bg-void p-2.5">
                  <span className="text-[9px] uppercase text-muted">Active Controls</span>
                  <p className="mt-1 text-lg font-semibold text-white">{automation.active_controls}</p>
                </div>
              </div>
            ) : (
              <p className="font-mono text-xs text-muted">
                {p5Eff
                  ? `${p5Eff.executions_by_status.SIMULATED_EXECUTED ?? 0} executed · ${p5Eff.executions_by_status.PENDING_APPROVAL ?? 0} pending`
                  : "No automation data loaded."}
              </p>
            )}
            <div className="mt-3 flex items-center justify-between border-t border-border pt-2 font-mono text-[9px] text-muted">
              <span>
                {automation
                  ? `${automation.failed_actions} failed · ${automation.rolled_back_actions} rolled back`
                  : "Simulated only"}
              </span>
              {authRequired && !analystToken && (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="text-[#cf4a3a] hover:underline"
                >
                  <KeyRound className="mr-1 inline h-3 w-3" /> Auth
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="panel flex flex-col p-4">
          <div className="mb-2.5 flex items-center justify-between border-b border-border pb-2">
            <h2 className="panel-title">Simulation Engine Status</h2>
            <Link href="/simulation" className="font-mono text-[9px] uppercase text-[#cf4a3a] hover:underline">
              Controls »
            </Link>
          </div>
          <div className="flex flex-1 flex-col justify-between font-mono text-xs tabular">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[9px] uppercase text-muted">Runtime State</span>
                <Badge value={sim?.status ?? data.simulation_status} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[9px] uppercase text-muted">Active Scenario</span>
                <span className="max-w-[180px] truncate text-white">
                  {sim?.scenario ?? data.simulation_scenario ?? "normal"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[9px] uppercase text-muted">Session UID</span>
                <span className="text-[#d4d4d4]">{sim?.session_uid ?? "—"}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div className="border border-border bg-void p-2 text-center">
                  <span className="block text-[8px] text-muted">TICKS</span>
                  <span className="text-sm font-semibold text-white">{sim?.tick_count ?? 0}</span>
                </div>
                <div className="border border-border bg-void p-2 text-center">
                  <span className="block text-[8px] text-muted">SPEED</span>
                  <span className="text-sm font-semibold text-white">{sim?.speed_multiplier ?? 1}x</span>
                </div>
                <div className="border border-border bg-void p-2 text-center">
                  <span className="block text-[8px] text-muted">ALERTS</span>
                  <span className="text-sm font-semibold text-[#cf4a3a]">{sim?.detections_created ?? 0}</span>
                </div>
              </div>
            </div>
            <p className="mt-3 border-t border-border pt-2 text-[9px] text-muted">
              {sim?.active_stage ? `Stage: ${sim.active_stage}` : "Isolated synthetic sandbox — zero external targets."}
            </p>
          </div>
        </section>
      </div>

      {/* Compromised & High-Risk Assets Table */}
      <section className="panel overflow-hidden">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Priority Assets Registry</h2>
            <p className="mt-0.5 font-mono text-[9px] text-muted">Compromised and highest current risk</p>
          </div>
          <Link href="/network" className="font-mono text-[9px] uppercase text-[#cf4a3a] hover:underline">
            Registry ({data.total_nodes}) »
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
                        className="font-semibold text-white hover:text-[#cf4a3a]"
                      >
                        {n.code}
                      </Link>
                      <span className="block text-[9px] text-muted">{n.name}</span>
                    </td>
                    <td className="text-[10px] uppercase text-muted">{n.zone}</td>
                    <td>
                      <Badge value={n.status} />
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <span className={n.risk_score >= 65 ? "text-[#cf4a3a]" : "text-white"}>
                          {n.risk_score.toFixed(1)}
                        </span>
                        <div className="hidden h-1.5 w-14 bg-[#1d1d1d] sm:block">
                          <div
                            className="h-full"
                            style={{
                              width: `${Math.min(100, n.risk_score)}%`,
                              backgroundColor: n.risk_score >= 65 ? "#cf4a3a" : "#9a9a9a",
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="text-muted">
                      <span className="text-[#cf4a3a]">{n.open_incidents}</span> / {n.detections}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Bottom Module Rail */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Link href="/network" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-[#cf4a3a]/60">
          <div className="flex items-center gap-2.5">
            <Network className="h-4 w-4 text-[#d4d4d4]" />
            <div>
              <p className="text-xs font-semibold text-white">Digital Twin</p>
              <p className="font-mono text-[9px] text-muted">
                {data.healthy_nodes} healthy · {data.isolated_nodes} contained
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
        </Link>

        <Link href="/threat-intel" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-[#cf4a3a]/60">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 text-[#cf4a3a]" />
            <div>
              <p className="text-xs font-semibold text-white">Threat Intelligence Centre</p>
              <p className="font-mono text-[9px] text-muted">
                {p5Iocs ? `${p5Iocs.pagination.total} normalized IOCs` : "IOCs & correlation"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
        </Link>

        <Link href="/ml-explainability" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-[#cf4a3a]/60">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-[#d4d4d4]" />
            <div>
              <p className="text-xs font-semibold text-white">ML Explainability Centre</p>
              <p className="font-mono text-[9px] text-muted">
                {mlStatus
                  ? `${mlStatus.active_model} (${mlStatus.is_fallback ? "fallback" : "active"})`
                  : "Calibration & risk bands"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
        </Link>
      </div>
    </motion.div>
  );
}
