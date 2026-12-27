"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import {
  Activity,
  ArrowUpRight,
  BrainCircuit,
  FileText,
  KeyRound,
  Network,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { analystTokenHeader } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  ActivityTimelineChart,
  SeverityDonut,
  ZoneExposurePanel,
} from "@/components/dashboard/CommandCenterCharts";
import { Badge, EmptyState, ErrorState, LoadingState, formatNumber, formatTime } from "@/components/ui";
import type { DashboardOverview, Paginated, Phase5EffectivenessMetrics, Phase5MLStatus, ThreatIndicator, Topology } from "@/types/sentinel";

const DashboardTopologyGraph = dynamic(
  () => import("@/network-map/TopologyGraph").then((m) => m.TopologyGraph),
  { ssr: false, loading: () => <div className="h-[320px] animate-pulse rounded border border-border/70 bg-void/70" /> },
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

function postureTone(posture: string): string {
  switch (posture) {
    case "CRITICAL":
      return "text-rose-glow";
    case "ELEVATED":
      return "text-amber-glow";
    case "GUARDED":
      return "text-cyan-glow";
    default:
      return "text-emerald-glow";
  }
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
  const { refreshToken, refresh, connectionState, analystToken, authRequired, setAuthModalOpen } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const canAccessProtected = Boolean(analystToken || !authRequired);

  const [hours, setHours] = useState<number>(24);
  const [eventFilter, setEventFilter] = useState<string>("all");
  const [selectedTopologyNodeId, setSelectedTopologyNodeId] = useState<number | null>(null);

  const { data, loading, error, refetch } = useApi<DashboardOverview>(
    "dashboard/overview",
    { hours },
    refreshToken,
  );
  const { data: topology } = useApi<Topology>("network/topology", undefined, refreshToken);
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

  const securityEvents = useMemo(() => {
    const raw = data?.recent_security_events ?? [];
    if (raw.length > 0) {
      return eventFilter === "all" ? raw : raw.filter((e) => e.channel === eventFilter || e.event_type === eventFilter);
    }
    return [];
  }, [data, eventFilter]);

  const topologyNodes = Array.isArray(topology?.nodes) ? topology.nodes : [];
  const topologyConnections = Array.isArray(topology?.connections) ? topology.connections : [];
  const selectedTopologyNode = topologyNodes.find((node) => node.id === selectedTopologyNodeId);

  if (loading && !data) return <LoadingState label="Synchronizing Command Center telemetry..." />;
  if (error && !data) return <ErrorState message={error} onRetry={refetch} />;
  if (!data) return <EmptyState message="No dashboard data available." />;

  const posture =
    data.security_posture ??
    (data.critical_incidents > 0 ? "CRITICAL" : data.active_incidents > 0 ? "ELEVATED" : "OPTIMAL");
  const exposureScore = data.threat_exposure_score ?? null;
  const compromisedCount = data.compromised_nodes ?? 0;
  const suspiciousOnly = data.suspicious_only_nodes ?? data.suspicious_nodes;
  const exposureBreakdown = data.exposure_breakdown;
  const automation = data.response_automation;
  const sim = data.simulation;
  const briefing = data.executive_briefing;
  const topNodes = data.top_risk_nodes ?? [];
  const zones = data.zone_exposure ?? [];

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }} className="space-y-4">
      <div className="flex flex-col gap-4 border-b border-border pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2 font-mono text-[9px] uppercase tracking-[0.15em]">
            <span className="inline-flex items-center gap-1.5 rounded-sm border border-cyan-glow/25 bg-cyan-glow/[0.06] px-2 py-1 text-cyan-glow">
              <Activity className="h-3 w-3" /> Operations overview
            </span>
            <span className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-1 ${connectionState === "connected" ? "border-emerald-glow/25 bg-emerald-glow/[0.05] text-emerald-glow" : "border-amber-glow/30 bg-amber-glow/[0.05] text-amber-glow"}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${connectionState === "connected" ? "bg-emerald-glow" : "bg-amber-glow"}`} />
              {connectionState === "connected" ? "Global status · live" : "Global status · syncing"}
            </span>
            <span className="text-muted">Synthetic environment</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ice md:text-[28px]">Command Center</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
            Live posture, detection, response and simulation state across the monitored environment.
            <span className="ml-2 font-mono text-[10px] text-muted/75">
              {data.total_nodes} assets · {data.model_version ?? "2.0.0-ts"} · {connectionState === "connected" ? "stream synchronized" : "REST snapshot"}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          <div className="flex items-center rounded border border-border bg-void/80 p-0.5" role="group" aria-label="Time range filter">
            {TIME_RANGES.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={() => setHours(r.hours)}
                aria-pressed={hours === r.hours}
                className={`rounded-sm px-2.5 py-1.5 font-mono text-[10px] font-semibold transition-colors ${
                  hours === r.hours ? "bg-cyan-glow/15 text-cyan-glow" : "text-muted hover:text-ice"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={refresh} className="btn-ghost px-2.5 py-1.5" title="Refresh all telemetry">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <Link href="/simulation" className="btn-primary whitespace-nowrap">
            <PlayCircle className="h-3.5 w-3.5" /> Simulation
          </Link>
          <Link href="/intelligence" className="btn-ghost whitespace-nowrap">
            <BrainCircuit className="h-3.5 w-3.5" /> Intelligence
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-md border border-border bg-panel md:grid-cols-5">
        <Link href="/analytics" className="group p-3 transition-colors hover:bg-elevated/55">
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted">Security Posture</p>
          <p className={`mt-1 font-mono text-lg font-bold tracking-wide ${postureTone(posture)}`}>{posture}</p>
          <p className="mt-1 font-mono text-[9px] tabular text-muted">
            Exposure {exposureScore !== null ? `${exposureScore.toFixed(1)}/100` : "—"}
          </p>
        </Link>

        <Link href="/incidents" className="group p-3 transition-colors hover:bg-elevated/55">
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted">Active Incidents</p>
          <p className={`mt-1 font-mono text-lg font-semibold tabular ${data.critical_incidents > 0 ? "text-rose-glow" : "text-ice"}`}>
            {data.active_incidents}
            <span className="ml-1.5 text-[10px] font-normal text-muted">{data.critical_incidents} critical</span>
          </p>
          <p className="mt-1 font-mono text-[9px] tabular text-muted">{data.open_incidents ?? data.active_incidents} open / investigating</p>
        </Link>

        <Link href="/network" className="group p-3 transition-colors hover:bg-elevated/55">
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted">Network Health</p>
          <p className={`mt-1 font-mono text-lg font-semibold tabular ${data.network_health_score >= 80 ? "text-emerald-glow" : data.network_health_score >= 60 ? "text-amber-glow" : "text-rose-glow"}`}>
            {formatNumber(data.network_health_score, 1)}%
          </p>
          <p className="mt-1 font-mono text-[9px] tabular text-muted">
            {compromisedCount} compromised · {suspiciousOnly} suspicious · {data.active_connections ?? 0} links up
          </p>
        </Link>

        <Link href="/detection" className="group p-3 transition-colors hover:bg-elevated/55">
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted">Detection Activity · {activeRangeLabel}</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular text-ice">
            {data.total_detections}
            <span className="ml-1.5 text-[10px] font-normal text-muted">{data.open_alerts ?? 0} open</span>
          </p>
          <p className="mt-1 font-mono text-[9px] tabular text-muted">{data.suppressed_duplicates ?? 0} duplicates suppressed</p>
        </Link>

        <Link href="/analytics" className="group p-3 transition-colors hover:bg-elevated/55">
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted">Response Time · MTTD / MTTR</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular text-cyan-glow">{formatDuration(data.mttd_seconds)}</p>
          <p className="mt-1 font-mono text-[9px] tabular text-muted">MTTR {formatDuration(data.mttr_seconds)}</p>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="panel flex flex-col xl:col-span-6">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Live Environment Map</h2>
              <p className="mt-0.5 font-mono text-[10px] text-muted">
                {topologyNodes.length || data.total_nodes} assets · {topologyConnections.length || data.active_connections || 0} links · stored topology
              </p>
            </div>
            <Link href="/network" className="font-mono text-[10px] text-cyan-glow hover:underline">
              Open Digital Twin →
            </Link>
          </div>
          {topologyNodes.length > 0 ? (
            <div className="px-3 pb-3">
              <DashboardTopologyGraph
                nodes={topologyNodes}
                connections={topologyConnections}
                selectedId={selectedTopologyNodeId}
                onSelect={setSelectedTopologyNodeId}
                layout="hierarchy"
                heightClassName="h-[320px]"
              />
              <div className="mt-2 flex min-h-7 items-center justify-between gap-3 font-mono text-[10px] text-muted">
                {selectedTopologyNode ? (
                  <>
                    <span className="truncate">
                      Selected <strong className="text-ice">{selectedTopologyNode.code}</strong> · {selectedTopologyNode.status} · risk {formatNumber(selectedTopologyNode.risk_score, 1)}
                    </span>
                    <Link href={`/network?search=${encodeURIComponent(selectedTopologyNode.code)}`} className="shrink-0 text-cyan-glow hover:underline">
                      Inspect asset →
                    </Link>
                  </>
                ) : (
                  <span>Select an asset node to inspect its current status and risk.</span>
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-[320px] items-center justify-center px-6 text-center font-mono text-[11px] text-muted">
              Stored topology is unavailable. Open the Digital Twin to retry.
            </div>
          )}
        </section>

        <section className="panel flex flex-col xl:col-span-3">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Live Threat Feed</h2>
              <p className="mt-0.5 font-mono text-[10px] text-muted">Stored security events · {activeRangeLabel}</p>
            </div>
            <Link href="/audit" className="font-mono text-[10px] text-cyan-glow hover:underline">View all →</Link>
          </div>
          <div className="flex flex-wrap gap-1 px-3 pb-2">
            {["all", "detection", "incident", "response", "telemetry"].map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setEventFilter(ch)}
                aria-pressed={eventFilter === ch}
                className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                  eventFilter === ch
                    ? "border-cyan-glow/55 bg-cyan-glow/15 text-cyan-glow"
                    : "border-border bg-void/40 text-muted hover:text-ice"
                }`}
              >
                {ch}
              </button>
            ))}
          </div>
          {securityEvents.length > 0 ? (
            <div className="max-h-[320px] flex-1 divide-y divide-border/50 overflow-y-auto">
              {securityEvents.slice(0, 8).map((ev) => (
                <Link
                  key={ev.event_uid}
                  href={securityEventHref(ev.channel, ev.event_type)}
                  aria-label={`Inspect ${ev.event_type} event: ${ev.summary}`}
                  className="flex items-start justify-between gap-2 border-l-2 border-transparent px-3 py-2.5 text-[10px] transition-colors hover:border-cyan-glow/60 hover:bg-elevated/40"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge value={ev.severity} />
                      <span className="font-mono text-[9px] uppercase text-cyan-glow">{ev.channel}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-ice/85">{ev.summary}</p>
                    {ev.node_code && <span className="mt-1 block font-mono text-[9px] text-muted">{ev.node_code}</span>}
                  </div>
                  <span className="shrink-0 font-mono text-[9px] tabular text-muted">{formatTime(ev.timestamp)}</span>
                </Link>
              ))}
            </div>
          ) : data.recent_events.length > 0 ? (
            <div className="max-h-[320px] flex-1 divide-y divide-border/50 overflow-y-auto">
              {data.recent_events.slice(0, 8).map((event) => (
                <Link
                  key={event.event_uid}
                  href={`/telemetry?node_code=${encodeURIComponent(event.node_code)}`}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 font-mono text-[10px] transition-colors hover:bg-elevated/40"
                >
                  <span className="text-cyan-glow">{event.node_code}</span>
                  <span className="truncate text-muted">{event.scenario_tag}</span>
                  <span className="shrink-0 tabular text-ice/75">{formatNumber(event.traffic_bytes, 0)} B</span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="flex min-h-[220px] flex-1 items-center justify-center px-4 text-center font-mono text-[10px] text-muted">
              No recorded events in this filter and time window.
            </div>
          )}
        </section>

        <section className="panel flex flex-col border-l-2 border-l-cyan-glow xl:col-span-3">
          <div className="panel-header">
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-cyan-glow" />
              <div>
                <h2 className="panel-title">AI Security Analyst</h2>
                <p className="mt-0.5 font-mono text-[9px] text-muted">Executive briefing · live state</p>
              </div>
            </div>
            {briefing && <Badge value={briefing.posture} />}
          </div>
          {briefing ? (
            <div className="flex flex-1 flex-col p-3.5">
              <p className="text-xs font-medium leading-relaxed text-ice">{briefing.headline}</p>
              <ul className="mt-3 space-y-2 text-[10px] leading-relaxed text-muted">
                {briefing.findings.slice(0, 3).map((finding, index) => (
                  <li key={index} className="border-l border-cyan-glow/50 pl-2">{finding}</li>
                ))}
              </ul>
              <div className="mt-auto border-t border-border/70 pt-2.5">
                <p className="mb-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-muted">Priority queue</p>
                {briefing.recommended_actions.slice(0, 2).map((action, index) => (
                  <Link key={index} href={action.href} className="flex items-center justify-between gap-2 py-1.5 text-[10px] text-ice/90 hover:text-cyan-glow">
                    <span className="truncate">
                      <span className={`mr-1.5 font-mono font-bold ${action.priority === "P1" ? "text-rose-glow" : action.priority === "P2" ? "text-amber-glow" : "text-cyan-glow"}`}>
                        {action.priority}
                      </span>
                      {action.label}
                    </span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 text-muted" />
                  </Link>
                ))}
              </div>
              <span className="mt-2 font-mono text-[9px] text-muted" title={briefing.source}>
                Source: {briefing.source} · {formatTime(briefing.generated_at)}
              </span>
            </div>
          ) : (
            <p className="p-4 text-xs text-muted">No executive briefing is available for this window.</p>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-6">
          <ActivityTimelineChart
            buckets={data.threat_activity ?? []}
            windowLabel={activeRangeLabel}
          />
        </div>
        <section className="panel flex flex-col xl:col-span-3">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Detection Severity</h2>
              <p className="mt-0.5 font-mono text-[10px] text-muted">Alert counts · click a severity to investigate</p>
            </div>
          </div>
          <div className="flex flex-1 items-center justify-center p-3">
            <SeverityDonut distribution={data.severity_distribution} />
          </div>
        </section>
        <section className="panel xl:col-span-3">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Quick Actions</h2>
              <p className="mt-0.5 font-mono text-[10px] text-muted">Operational drill-downs</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 p-3">
            {[
              { href: "/incidents", label: "Incident Command", icon: ShieldAlert },
              { href: "/network", label: "View Digital Twin", icon: Network },
              { href: "/analytics", label: "Threat Analytics", icon: Activity },
              { href: "/reports", label: "Generate Report", icon: FileText },
            ].map((action) => {
              const Icon = action.icon;
              return (
                <Link
                  key={action.href}
                  href={action.href}
                  className="flex min-h-[66px] flex-col items-center justify-center gap-1.5 rounded border border-border/70 bg-void/50 p-2 text-center text-[10px] font-medium text-ice transition-colors hover:border-cyan-glow/40 hover:bg-cyan-glow/[0.06] hover:text-cyan-glow"
                >
                  <Icon className="h-4 w-4 text-cyan-glow" />
                  {action.label}
                </Link>
              );
            })}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Exposure &amp; Zone Risk</h2>
            <Link href="/network" className="font-mono text-[10px] text-cyan-glow hover:underline">
              3D Twin →
            </Link>
          </div>
          <div className="space-y-3 p-3.5">
            {exposureBreakdown && (
              <div>
                <p className="mb-2 font-mono text-[9px] uppercase tracking-[0.14em] text-muted">
                  Exposure Score Components · {exposureScore?.toFixed(1) ?? 0}/100
                </p>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] tabular">
                  <div className="flex justify-between rounded border border-border/60 bg-void/50 px-2 py-1">
                    <span className="text-muted">Surface</span>
                    <span className="text-ice">{exposureBreakdown.attack_surface}</span>
                  </div>
                  <div className="flex justify-between rounded border border-border/60 bg-void/50 px-2 py-1">
                    <span className="text-muted">Compromise</span>
                    <span className="text-rose-glow">{exposureBreakdown.compromised_assets}</span>
                  </div>
                  <div className="flex justify-between rounded border border-border/60 bg-void/50 px-2 py-1">
                    <span className="text-muted">Incidents</span>
                    <span className="text-amber-glow">{exposureBreakdown.active_incidents}</span>
                  </div>
                  <div className="flex justify-between rounded border border-border/60 bg-void/50 px-2 py-1">
                    <span className="text-muted">Policy / alerts</span>
                    <span className="text-cyan-glow">{(exposureBreakdown.policy_violations + exposureBreakdown.open_alerts).toFixed(1)}</span>
                  </div>
                </div>
              </div>
            )}
            <ZoneExposurePanel zones={zones} />
          </div>
        </section>

        <section className="panel flex flex-col">
          <div className="panel-header">
            <h2 className="panel-title">Response Automation (SOAR)</h2>
            <Link href="/response" className="font-mono text-[10px] text-cyan-glow hover:underline">
              Console →
            </Link>
          </div>
          <div className="flex flex-1 flex-col justify-between p-4">
            {automation ? (
              <div className="grid grid-cols-2 gap-2.5 font-mono text-xs tabular">
                <div className="rounded border border-border/70 bg-void/50 p-2.5">
                  <span className="text-[9px] uppercase text-muted">Playbooks Active</span>
                  <p className="mt-1 text-lg font-semibold text-ice">
                    {automation.playbooks_enabled}
                    <span className="text-xs font-normal text-muted"> / {automation.playbooks_total}</span>
                  </p>
                </div>
                <div className="rounded border border-border/70 bg-void/50 p-2.5">
                  <span className="text-[9px] uppercase text-muted">Pending Approval</span>
                  <p className={`mt-1 text-lg font-semibold ${automation.pending_approvals > 0 ? "text-amber-glow" : "text-emerald-glow"}`}>
                    {automation.pending_approvals}
                  </p>
                </div>
                <div className="rounded border border-border/70 bg-void/50 p-2.5">
                  <span className="text-[9px] uppercase text-muted">Verified Executed</span>
                  <p className="mt-1 text-lg font-semibold text-emerald-glow">{automation.simulated_executed}</p>
                </div>
                <div className="rounded border border-border/70 bg-void/50 p-2.5">
                  <span className="text-[9px] uppercase text-muted">Active Controls</span>
                  <p className="mt-1 text-lg font-semibold text-cyan-glow">{automation.active_controls}</p>
                </div>
              </div>
            ) : (
              <p className="font-mono text-xs text-muted">
                {p5Eff ? `${p5Eff.executions_by_status.SIMULATED_EXECUTED ?? 0} executed · ${p5Eff.executions_by_status.PENDING_APPROVAL ?? 0} pending` : "No automation data loaded."}
              </p>
            )}
            <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2.5 font-mono text-[10px] text-muted">
              <span>
                {automation ? `${automation.failed_actions} failed · ${automation.rolled_back_actions} rolled back` : "Simulated only"}
              </span>
              {authRequired && !analystToken && (
                <button type="button" onClick={() => setAuthModalOpen(true)} className="text-amber-glow hover:underline">
                  <KeyRound className="mr-1 inline h-3 w-3" /> Auth
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="panel flex flex-col">
          <div className="panel-header">
            <h2 className="panel-title">Simulation Engine Status</h2>
            <Link href="/simulation" className="font-mono text-[10px] text-cyan-glow hover:underline">
              Controls →
            </Link>
          </div>
          <div className="flex flex-1 flex-col justify-between p-4 font-mono text-xs tabular">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-muted">Runtime State</span>
                <Badge value={sim?.status ?? data.simulation_status} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-muted">Active Scenario</span>
                <span className="truncate max-w-[180px] text-ice">{sim?.scenario ?? data.simulation_scenario ?? "normal"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-muted">Session UID</span>
                <span className="text-cyan-glow">{sim?.session_uid ?? "—"}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1.5">
                <div className="rounded border border-border/60 bg-void/50 p-2 text-center">
                  <span className="block text-[9px] text-muted">TICKS</span>
                  <span className="text-sm font-semibold text-ice">{sim?.tick_count ?? 0}</span>
                </div>
                <div className="rounded border border-border/60 bg-void/50 p-2 text-center">
                  <span className="block text-[9px] text-muted">SPEED</span>
                  <span className="text-sm font-semibold text-cyan-glow">{sim?.speed_multiplier ?? 1}x</span>
                </div>
                <div className="rounded border border-border/60 bg-void/50 p-2 text-center">
                  <span className="block text-[9px] text-muted">ALERTS</span>
                  <span className="text-sm font-semibold text-amber-glow">{sim?.detections_created ?? 0}</span>
                </div>
              </div>
            </div>
            <p className="mt-3 border-t border-border/60 pt-2.5 text-[10px] text-muted">
              {sim?.active_stage ? `Stage: ${sim.active_stage}` : "Isolated synthetic sandbox — zero external targets."}
            </p>
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="panel xl:col-span-12">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Priority Assets</h2>
              <p className="mt-1 font-mono text-[9px] text-muted">Compromised and highest current risk</p>
            </div>
            <Link href="/network" className="font-mono text-[10px] text-cyan-glow hover:underline">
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
                        <Link href={`/network?search=${encodeURIComponent(n.code)}`} className="font-semibold text-cyan-glow hover:underline">
                          {n.code}
                        </Link>
                        <span className="block font-sans text-[10px] text-muted">{n.name}</span>
                      </td>
                      <td className="text-[10px] uppercase text-muted">{n.zone}</td>
                      <td><Badge value={n.status} /></td>
                      <td>
                        <div className="flex items-center gap-2">
                          <span className={n.risk_score >= 65 ? "text-rose-glow" : n.risk_score >= 35 ? "text-amber-glow" : "text-emerald-glow"}>
                            {n.risk_score.toFixed(1)}
                          </span>
                          <div className="hidden h-1 w-12 overflow-hidden rounded-sm bg-void sm:block">
                            <div
                              className="h-full"
                              style={{
                                width: `${Math.min(100, n.risk_score)}%`,
                                backgroundColor: n.risk_score >= 65 ? "#f43f5e" : n.risk_score >= 35 ? "#f59e0b" : "#10b981",
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="text-muted">
                        <span className="text-rose-glow">{n.open_incidents}</span> / {n.detections}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

      </div>

      {/* Bottom Compact Module Rail (preserves IOC count & ML status links) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Link href="/network" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-slate-500">
          <div className="flex items-center gap-2.5">
            <Network className="h-4 w-4 text-cyan-glow" />
            <div>
              <p className="text-xs font-semibold text-ice">Digital Twin</p>
              <p className="font-mono text-[10px] text-muted">{data.healthy_nodes} healthy · {data.isolated_nodes} contained</p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
        </Link>

        <Link href="/threat-intel" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-slate-500">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-4 w-4 text-amber-glow" />
            <div>
              <p className="text-xs font-semibold text-ice">Threat Intelligence Centre</p>
              <p className="font-mono text-[10px] text-muted">
                {p5Iocs ? `${p5Iocs.pagination.total} normalized IOCs` : "IOCs & correlation"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
        </Link>

        <Link href="/ml-explainability" className="panel flex items-center justify-between px-4 py-3 transition-colors hover:border-slate-500">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-slate-300" />
            <div>
              <p className="text-xs font-semibold text-ice">ML Explainability Centre</p>
              <p className="font-mono text-[10px] text-muted">
                {mlStatus ? `${mlStatus.active_model} (${mlStatus.is_fallback ? "fallback" : "active"})` : "Calibration & risk bands"}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-3.5 w-3.5 text-muted" />
        </Link>
      </div>
    </motion.div>
  );
}
