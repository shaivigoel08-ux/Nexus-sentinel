"use client";

import { useMemo, useState } from "react";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";
import Link from "next/link";
import {
  Activity,
  ArrowDownUp,
  CheckCircle2,
  Cpu,
  GitBranch,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { ApiError, analystTokenHeader, apiDelete, apiPatch, apiPost } from "@/services/api";
import { RuleEditorModal } from "@/components/detection/RuleEditorModal";
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  Modal,
  PageHeader,
  Panel,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { DetectionRule, Paginated, ThreatDetection } from "@/types/sentinel";

interface DetectionStats {
  total_detections: number;
  open_alerts?: number;
  acknowledged_alerts?: number;
  investigating_alerts?: number;
  resolved_alerts?: number;
  suppressed_duplicates?: number;
  severity_distribution: Record<string, number>;
  mean_anomaly_score: number;
  mean_risk_score?: number;
  mean_confidence?: number;
  rules_total?: number;
  rules_enabled?: number;
  model: Record<string, unknown>;
  synthetic_only: boolean;
}

export default function DetectionPage() {
  const { refreshToken, refresh, pushToast, authRequired, analystToken, setAuthModalOpen } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);

  const [tab, setTab] = useState<"alerts" | "rules">("alerts");
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("");
  const [alertStatus, setAlertStatus] = useState("");
  const [ruleFilter, setRuleFilter] = useState("");
  const [ruleTypeFilter, setRuleTypeFilter] = useState("");
  const [category, setCategory] = useState("");
  const [sortBy, setSortBy] = useState("detected_at");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [triageNote, setTriageNote] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleModalMode, setRuleModalMode] = useState<"create" | "edit">("create");
  const [editingRule, setEditingRule] = useState<DetectionRule | null>(null);

  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestForm, setIngestForm] = useState({
    node_code: "NS-SRV-003",
    destination_node_code: "NS-DB-001",
    auth_failures: 16,
    connection_frequency: 65,
    bytes_out_ratio: 0.45,
    cpu_utilization: 35,
    protocol: "PostgreSQL",
    destination_port: 5432,
  });

  const { data: stats, refetch: refetchStats } = useApi<DetectionStats>("detection/stats", undefined, refreshToken);
  const { data: rulesData, refetch: refetchRules } = useApi<{ items: DetectionRule[] }>(
    "detection/rules",
    undefined,
    refreshToken,
  );
  const {
    data: threats,
    loading,
    error,
    refetch: refetchThreats,
  } = useApi<Paginated<ThreatDetection>>(
    "detection/threats",
    {
      severity: severity || undefined,
      status: alertStatus || undefined,
      rule_uid: ruleFilter || undefined,
      rule_type: ruleTypeFilter || undefined,
      category: category || undefined,
      search: search.trim() || undefined,
      sort_by: sortBy,
      sort_order: sortOrder,
      page_size: 60,
    },
    refreshToken,
  );

  const rules = useMemo(() => rulesData?.items ?? [], [rulesData]);
  const items = useMemo(() => threats?.items ?? [], [threats]);
  const selected = useMemo(() => {
    if (items.length === 0) return null;
    return items.find((item) => item.id === selectedId) ?? items[0];
  }, [items, selectedId]);

  const categories = useMemo(
    () => Array.from(new Set(items.map((t) => t.threat_category))).sort(),
    [items],
  );

  async function acknowledgeAlert(det: ThreatDetection) {
    setBusyId(`ack-${det.id}`);
    try {
      await apiPost<ThreatDetection>(`detection/threats/${det.id}/acknowledge`, {
        note: triageNote.trim() || "Alert acknowledged by analyst in Security Analytics Engine.",
      });
      pushToast({ tone: "success", title: "Alert acknowledged", detail: `${det.detection_uid} marked acknowledged.` });
      setTriageNote("");
      refetchThreats();
      refetchStats();
      refresh();
    } catch (err) {
      pushToast({ tone: "error", title: "Acknowledgement failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyId(null);
    }
  }

  async function updateAlertStatus(det: ThreatDetection, nextStatus: string) {
    setBusyId(`status-${det.id}-${nextStatus}`);
    try {
      await apiPatch<ThreatDetection>(`detection/threats/${det.id}`, {
        alert_status: nextStatus,
        acknowledgement_note: triageNote.trim() || undefined,
      });
      pushToast({ tone: "success", title: "Alert workflow updated", detail: `${det.detection_uid} → ${nextStatus}` });
      setTriageNote("");
      refetchThreats();
      refetchStats();
      refresh();
    } catch (err) {
      pushToast({ tone: "error", title: "Workflow update failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyId(null);
    }
  }

  async function toggleRuleEnabled(rule: DetectionRule) {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusyId(`rule-${rule.rule_uid}`);
    try {
      await apiPatch<DetectionRule>(
        `detection/rules/${encodeURIComponent(rule.rule_uid)}`,
        { enabled: !rule.enabled },
        authHeaders,
      );
      pushToast({
        tone: "success",
        title: !rule.enabled ? "Rule enabled" : "Rule disabled",
        detail: `${rule.name} (${rule.rule_uid})`,
      });
      refetchRules();
      refetchStats();
    } catch (err) {
      pushToast({ tone: "error", title: "Rule update failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteRule(rule: DetectionRule) {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusyId(`del-${rule.rule_uid}`);
    try {
      await apiDelete(`detection/rules/${encodeURIComponent(rule.rule_uid)}`, authHeaders);
      pushToast({ tone: "success", title: "Custom rule deleted", detail: rule.rule_uid });
      refetchRules();
      refetchStats();
    } catch (err) {
      pushToast({ tone: "error", title: "Delete failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyId(null);
    }
  }

  async function submitBusTestEvent(e: React.FormEvent) {
    e.preventDefault();
    setBusyId("ingest");
    try {
      const res = await apiPost<{
        originating_event_uid: string;
        suppressed: boolean;
        suppressed_by_alert_uid: string | null;
        detection: { detection_uid: string; rule_uid: string; risk_score: number } | null;
      }>("events/ingest", {
        ...ingestForm,
        scenario_tag: "manual_security_probe",
      });
      pushToast({
        tone: "success",
        title: res.suppressed
          ? "Duplicate Alert Suppressed"
          : res.detection
            ? `Alert ${res.detection.detection_uid} Generated`
            : "Event Evaluated Below Threshold",
        detail: res.suppressed
          ? `Suppressed under active alert ${res.suppressed_by_alert_uid} (Origin ${res.originating_event_uid})`
          : res.detection
            ? `Originated from ${res.originating_event_uid} via ${res.detection.rule_uid} (Risk ${res.detection.risk_score})`
            : `Bus event ${res.originating_event_uid} logged without rule match.`,
      });
      setIngestOpen(false);
      refetchThreats();
      refetchStats();
      refetchRules();
      refresh();
    } catch (err) {
      pushToast({ tone: "error", title: "Event ingestion failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 04 / SECURITY ANALYTICS ENGINE"
        title="Threat Detection & Security Analytics"
        description="Unified multi-engine alert pipeline combining configurable rules, thresholds, behavioral ML anomaly scoring, event/IOC correlation, composite risk, duplicate suppression, and triage workflows — originating cleanly from SharedEventBus."
        action={
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost" onClick={() => setIngestOpen(true)}>
              <Zap className="h-3.5 w-3.5 text-cyan-glow" /> Test Pipeline via Event Bus
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                if (authRequired && !analystToken) {
                  setAuthModalOpen(true);
                  return;
                }
                setRuleModalMode("create");
                setEditingRule(null);
                setRuleModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> New Detection Rule
            </button>
          </div>
        }
      />

      {/* Analytics Engine KPI Strip */}
      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          label="Total Alerts"
          value={formatNumber(stats?.total_detections)}
          hint={`${stats?.open_alerts ?? 0} open · ${stats?.acknowledged_alerts ?? 0} ack`}
          tone="rose"
          icon={<ShieldAlert className="h-4 w-4" />}
        />
        <KpiCard
          label="Suppressed Duplicates"
          value={formatNumber(stats?.suppressed_duplicates ?? 0)}
          hint="Deduplicated inside cooldowns"
          tone="cyan"
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <KpiCard
          label="Mean Risk Score"
          value={`${formatNumber(stats?.mean_risk_score ?? 0, 1)}/100`}
          hint={`${stats?.severity_distribution?.CRITICAL ?? 0} CRITICAL · ${stats?.severity_distribution?.HIGH ?? 0} HIGH`}
          tone="amber"
          icon={<Activity className="h-4 w-4" />}
        />
        <KpiCard
          label="Mean Confidence"
          value={`${Math.round((stats?.mean_confidence ?? 0) * 100)}%`}
          hint={`Ensemble anomaly mean ${formatNumber(stats?.mean_anomaly_score, 3)}`}
          tone="emerald"
          icon={<Cpu className="h-4 w-4" />}
        />
        <KpiCard
          label="Active Rules"
          value={`${stats?.rules_enabled ?? rules.filter((r) => r.enabled).length} / ${stats?.rules_total ?? rules.length}`}
          hint="Rule · Threshold · Corr · ML"
          tone="violet"
          icon={<Sliders className="h-4 w-4" />}
        />
      </div>

      {/* Mode Switch Tabs */}
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab("alerts")}
            className={`rounded-lg border px-4 py-2 font-mono text-xs transition ${
              tab === "alerts"
                ? "border-cyan-glow/60 bg-cyan-glow/15 text-cyan-glow"
                : "border-border bg-elevated/40 text-muted hover:text-ice"
            }`}
          >
            Alert Queue & Explainability ({threats?.pagination?.total ?? items.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("rules")}
            className={`rounded-lg border px-4 py-2 font-mono text-xs transition ${
              tab === "rules"
                ? "border-cyan-glow/60 bg-cyan-glow/15 text-cyan-glow"
                : "border-border bg-elevated/40 text-muted hover:text-ice"
            }`}
          >
            Detection Rules Engine ({rules.length})
          </button>
        </div>
        <span className="hidden font-mono text-[10px] text-muted sm:inline">
          Origin: Central Event Bus · Synthetic Sandbox Telemetry
        </span>
      </div>

      {tab === "alerts" ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left 7 columns: Search, Filters, Sorting & Alert Ledger */}
          <Panel
            title="Security Alert Queue"
            subtitle="All alerts originated from SharedEventBus with deduplication and evidence provenance"
            className="xl:col-span-7"
            bodyClassName="p-0"
          >
            <div className="grid grid-cols-1 gap-2 border-b border-border/70 bg-void/40 p-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative lg:col-span-2">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
                <input
                  className="input pl-8 text-xs"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Alert ID, asset, rule, IP, category, why flagged..."
                />
              </div>

              <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="input text-xs" aria-label="Filter Severity">
                <option value="">All Severities</option>
                {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>

              <select value={alertStatus} onChange={(e) => setAlertStatus(e.target.value)} className="input text-xs" aria-label="Filter Status">
                <option value="">All Triage Statuses</option>
                {["open", "acknowledged", "investigating", "resolved", "dismissed"].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>

              <select value={ruleFilter} onChange={(e) => setRuleFilter(e.target.value)} className="input text-xs" aria-label="Filter Rule">
                <option value="">All Detection Rules</option>
                {rules.map((r) => (
                  <option key={r.rule_uid} value={r.rule_uid}>{r.name}</option>
                ))}
              </select>

              <select value={ruleTypeFilter} onChange={(e) => setRuleTypeFilter(e.target.value)} className="input text-xs" aria-label="Filter Engine Type">
                <option value="">All Rule Engines</option>
                <option value="threshold">Threshold</option>
                <option value="signature">Signature</option>
                <option value="correlation">Correlation</option>
                <option value="anomaly">Behavioral ML</option>
              </select>

              <select value={category} onChange={(e) => setCategory(e.target.value)} className="input text-xs" aria-label="Filter Category">
                <option value="">All Event Categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <div className="flex gap-1.5">
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="input flex-1 text-xs" aria-label="Sort Alerts">
                  <option value="detected_at">Sort: Timestamp</option>
                  <option value="risk_score">Sort: Risk Score</option>
                  <option value="severity">Sort: Severity</option>
                  <option value="confidence">Sort: Confidence</option>
                  <option value="suppressed_count">Sort: Suppressed</option>
                </select>
                <button
                  type="button"
                  onClick={() => setSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))}
                  className="btn-ghost px-2.5"
                  title={`Order: ${sortOrder.toUpperCase()}`}
                >
                  <ArrowDownUp className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {loading && !threats ? (
              <LoadingState />
            ) : error ? (
              <ErrorState message={error} onRetry={refetchThreats} />
            ) : items.length === 0 ? (
              <EmptyState message="No alerts match your filters." />
            ) : (
              <div className="max-h-[680px] overflow-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Alert / Rule</th>
                      <th>Source → Destination</th>
                      <th>Category</th>
                      <th>Risk</th>
                      <th>Severity</th>
                      <th>Status</th>
                      <th>Confidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((t) => (
                      <tr
                        key={t.id}
                        onClick={() => setSelectedId(t.id)}
                        className={`cursor-pointer ${selected?.id === t.id ? "bg-cyan-glow/10" : ""}`}
                      >
                        <td>
                          <div className="font-mono text-[11px] font-semibold text-ice">{t.detection_uid}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1">
                            {t.rule_type && <Badge value={t.rule_type} />}
                            <span className="truncate max-w-[160px] text-[10px] text-muted">{t.rule_name ?? "Behavioral ML"}</span>
                            {(t.suppressed_count ?? 0) > 0 && (
                              <span className="chip border-amber-glow/40 bg-amber-glow/10 font-mono text-[9px] text-amber-glow">
                                +{t.suppressed_count} suppressed
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="font-mono text-[11px]">
                          <span className="text-cyan-glow">{t.node_code}</span>
                          {(t.destination_node_code || t.destination_ip) && (
                            <span className="text-muted">
                              {" "}→ {t.destination_node_code ?? t.destination_ip}
                            </span>
                          )}
                          <div className="text-[10px] text-muted">{formatTime(t.detected_at)}</div>
                        </td>
                        <td className="text-[11px] text-ice/90">{t.threat_category.replaceAll("_", " ")}</td>
                        <td className="font-mono text-xs text-amber-glow">{formatNumber(t.risk_score ?? 50, 0)}</td>
                        <td><Badge value={t.severity} /></td>
                        <td><Badge value={t.alert_status ?? "open"} /></td>
                        <td className="font-mono text-xs text-cyan-glow">{Math.round(t.confidence * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {/* Right 5 columns: Full 11-Field Alert Explainability & Investigation Panel */}
          <div className="space-y-5 xl:col-span-5">
            <Panel
              title="Why This Alert Was Generated"
              subtitle="Rule conditions, behavioral attribution, correlation evidence & triage actions"
            >
              {selected ? (
                <div className="space-y-4">
                  {/* Header: Unique Alert ID, Severity, Status & Originating Event Bus */}
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border/60 pb-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-mono text-sm font-semibold text-ice">{selected.detection_uid}</p>
                        <Badge value={selected.severity} />
                        <Badge value={selected.alert_status ?? "open"} />
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-muted">
                        Detected {formatTime(selected.detected_at)}
                        {(selected.suppressed_count ?? 0) > 0 && ` · +${selected.suppressed_count} duplicates suppressed until ${formatTime(selected.last_seen_at)}`}
                      </p>
                      {selected.originating_event_uid && (
                        <p className="mt-0.5 font-mono text-[10px] text-cyan-glow/85">
                          Event Engine Origin: {selected.originating_event_uid}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Source -> Destination Asset & Category Metadata */}
                  <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                    <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                      <span className="font-mono text-[10px] uppercase text-muted">Source Asset</span>
                      <p className="mt-0.5 font-mono font-semibold text-cyan-glow">{selected.node_code}</p>
                      <p className="text-[10px] text-muted">{selected.node_name}{selected.source_ip ? ` · ${selected.source_ip}` : ""}</p>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                      <span className="font-mono text-[10px] uppercase text-muted">Destination Asset</span>
                      {selected.destination_node_code || selected.destination_ip ? (
                        <>
                          <p className="mt-0.5 font-mono font-semibold text-ice">
                            {selected.destination_node_code ?? selected.destination_ip}
                          </p>
                          <p className="text-[10px] text-muted">
                            {selected.destination_node_name ?? "External / Unmapped"}{selected.protocol ? ` · ${selected.protocol}:${selected.destination_port ?? ""}` : ""}
                          </p>
                        </>
                      ) : (
                        <p className="mt-1 text-[10px] text-muted">Host-local telemetry</p>
                      )}
                    </div>
                  </div>

                  {/* Risk Score, Confidence, Category & Rule Summary */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-muted">Risk Score</p>
                      <p className="mt-0.5 font-mono text-lg font-bold text-amber-glow">{formatNumber(selected.risk_score ?? 50, 0)}/100</p>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-muted">Confidence</p>
                      <p className="mt-0.5 font-mono text-lg font-bold text-cyan-glow">{Math.round(selected.confidence * 100)}%</p>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-muted">Rule Engine</p>
                      <div className="mt-1">{selected.rule_type ? <Badge value={selected.rule_type} /> : <Badge value="anomaly" />}</div>
                    </div>
                  </div>

                  {/* Detection Rule & Category */}
                  <div className="rounded-lg border border-cyan-glow/25 bg-cyan-glow/5 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ice">{selected.rule_name ?? "Behavioral Baseline"}</span>
                      {selected.rule_uid && <span className="font-mono text-[10px] text-cyan-glow">{selected.rule_uid}</span>}
                    </div>
                    <p className="mt-0.5 text-[11px] text-amber-glow">Category: {selected.threat_category}</p>
                    <p className="mt-1 text-[11px] text-muted">{selected.classification_reason}</p>
                    {selected.signal_agreement && (
                      <p className="mt-1 font-mono text-[10px] text-emerald-glow">{selected.signal_agreement}</p>
                    )}
                  </div>

                  {/* Why Flagged + Matched Rule Conditions Evidence */}
                  <div>
                    <p className="label">Alert Generation Rationale & Evidence</p>
                    <ul className="space-y-1.5 rounded-lg border border-border/60 bg-void/40 p-3 text-[11px] text-ice/90">
                      {(selected.evidence?.why_flagged ?? [selected.explanation]).map((reason, idx) => (
                        <li key={idx} className="leading-relaxed">• {reason}</li>
                      ))}
                    </ul>

                    {(selected.evidence?.rule_conditions ?? []).length > 0 && (
                      <div className="mt-2 space-y-1.5">
                        {selected.evidence!.rule_conditions!.map((rc, i) => (
                          <div key={i} className="flex items-center justify-between rounded border border-border/50 bg-void/60 px-2.5 py-1.5 font-mono text-[10px]">
                            <span className="text-ice/85">{rc.metric} {rc.operator} {String(rc.threshold)}</span>
                            <span className="text-amber-glow">observed: {String(rc.observed)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Risk Score Breakdown + Behavioral Feature Z-Scores */}
                  {selected.risk_breakdown && Object.keys(selected.risk_breakdown).length > 0 && (
                    <div>
                      <p className="label">Composite Risk Breakdown</p>
                      <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                        <div className="rounded border border-border/50 bg-void/40 px-2.5 py-1">Rule Weight: {selected.risk_breakdown.rule_component ?? 0}</div>
                        <div className="rounded border border-border/50 bg-void/40 px-2.5 py-1">Behavioral ML: {selected.risk_breakdown.behavioral_component ?? 0}</div>
                        <div className="rounded border border-border/50 bg-void/40 px-2.5 py-1">Correlation/IOC: {selected.risk_breakdown.correlation_component ?? 0}</div>
                        <div className="rounded border border-border/50 bg-void/40 px-2.5 py-1">Asset Crit: {selected.risk_breakdown.criticality_component ?? 0}</div>
                      </div>
                    </div>
                  )}

                  {(selected.feature_contributions?.top_features ?? []).length > 0 && (
                    <div>
                      <p className="label">Top Behavioral Drivers (z-score)</p>
                      <div className="space-y-1.5">
                        {(selected.feature_contributions?.top_features ?? []).slice(0, 4).map((f) => {
                          const magnitude = f.abs_z_score ?? Math.abs(f.contribution ?? 0);
                          return (
                            <div key={f.feature}>
                              <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                                <span className="text-ice/80">{f.label ?? f.feature.replaceAll("_", " ")}</span>
                                <span className="shrink-0 text-amber-glow">|z| {formatNumber(magnitude, 2)} · {formatNumber(f.value, 1)}</span>
                              </div>
                              <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-elevated">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-cyan-glow to-amber-glow"
                                  style={{ width: `${Math.min(100, (magnitude / 6) * 100)}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Recommended Investigation Playbook */}
                  {selected.recommended_investigation && (
                    <div className="rounded-lg border border-emerald-glow/25 bg-emerald-glow/5 p-3">
                      <p className="label text-emerald-glow">Recommended Investigation</p>
                      <p className="text-[11px] leading-relaxed text-ice/90">{selected.recommended_investigation}</p>
                    </div>
                  )}

                  {/* Related Incidents */}
                  <div>
                    <p className="label">Related Incidents ({(selected.related_incidents ?? []).length || (selected.incident_id ? 1 : 0)})</p>
                    {(selected.related_incidents ?? []).length > 0 ? (
                      <div className="space-y-1.5">
                        {selected.related_incidents!.map((inc) => (
                          <div key={inc.id} className="flex items-center justify-between gap-2 rounded border border-border/60 bg-void/40 px-2.5 py-2 text-[11px]">
                            <div className="min-w-0">
                              <span className="font-mono text-cyan-glow">{inc.incident_uid}</span>
                              <span className="ml-2 truncate text-ice/85">{inc.title}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Badge value={inc.status} />
                              <Link href={`/intelligence?incident=${inc.id}`} className="text-[10px] text-cyan-glow hover:underline">
                                AI
                              </Link>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : selected.incident_id !== null ? (
                      <Link href={`/intelligence?incident=${selected.incident_id}`} className="text-xs text-cyan-glow hover:underline">
                        Linked Incident #{selected.incident_id}
                      </Link>
                    ) : (
                      <p className="text-[11px] text-muted">No related incidents linked yet.</p>
                    )}
                  </div>

                  {/* Analyst Acknowledgement & Investigation Triage Workflow */}
                  <div className="space-y-2 border-t border-border/60 pt-3">
                    <input
                      className="input text-xs"
                      value={triageNote}
                      onChange={(e) => setTriageNote(e.target.value)}
                      placeholder="Optional triage or acknowledgement note..."
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busyId !== null || selected.alert_status === "acknowledged"}
                        onClick={() => void acknowledgeAlert(selected)}
                        className="btn-primary text-xs"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {selected.alert_status === "acknowledged" ? "Acknowledged" : "Acknowledge Alert"}
                      </button>
                      {selected.incident_id !== null && (
                        <Link href={`/intelligence?incident=${selected.incident_id}`} className="btn-ghost justify-center text-xs">
                          <Sparkles className="h-3.5 w-3.5 text-cyan-glow" /> Investigate in AI
                        </Link>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(["investigating", "resolved", "dismissed"] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={busyId !== null || selected.alert_status === st}
                          onClick={() => void updateAlertStatus(selected, st)}
                          className="btn-ghost py-1 text-[10px] capitalize"
                        >
                          Mark {st}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <EmptyState message="Select an alert in the queue to inspect rule evidence and investigation workflows." />
              )}
            </Panel>
          </div>
        </div>
      ) : (
        /* Tab 2: Configurable Detection Rules Engine */
        <Panel
          title="Configurable Security Detection Rules"
          subtitle="Enable, disable, tune thresholds/windows, or add custom rules executed on every SharedEventBus telemetry event"
          bodyClassName="p-0"
          action={
            <button
              type="button"
              className="btn-primary text-xs"
              onClick={() => {
                if (authRequired && !analystToken) {
                  setAuthModalOpen(true);
                  return;
                }
                setRuleModalMode("create");
                setEditingRule(null);
                setRuleModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add Custom Rule
            </button>
          }
        >
          {rules.length === 0 ? (
            <EmptyState message="No detection rules loaded." />
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Rule UID / Name</th>
                    <th>Type</th>
                    <th>Severity</th>
                    <th>Conditions & Windows</th>
                    <th>Hits / Suppressed</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.rule_uid}>
                      <td>
                        <div className="font-mono text-xs font-semibold text-ice">{r.name}</div>
                        <div className="font-mono text-[10px] text-cyan-glow">{r.rule_uid} · {r.mitre_technique}</div>
                        <p className="mt-0.5 max-w-md text-[10px] text-muted">{r.description}</p>
                      </td>
                      <td><Badge value={r.rule_type} /></td>
                      <td><Badge value={r.severity} /></td>
                      <td className="font-mono text-[10px]">
                        <div className="text-ice/90">{JSON.stringify(r.conditions)}</div>
                        <div className="text-muted">window {r.window_seconds}s · suppress {r.suppression_window_seconds}s</div>
                      </td>
                      <td className="font-mono text-xs">
                        <span className="text-amber-glow">{r.hits_count} hits</span>
                        <span className="block text-[10px] text-cyan-glow">{r.suppressed_count} suppressed</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void toggleRuleEnabled(r)}
                          className={`rounded-md border px-2.5 py-1 font-mono text-[10px] transition ${
                            r.enabled
                              ? "border-emerald-glow/40 bg-emerald-glow/15 text-emerald-glow"
                              : "border-border bg-elevated/60 text-muted"
                          }`}
                        >
                          {r.enabled ? "ENABLED" : "DISABLED"}
                        </button>
                      </td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (authRequired && !analystToken) {
                                setAuthModalOpen(true);
                                return;
                              }
                              setRuleModalMode("edit");
                              setEditingRule(r);
                              setRuleModalOpen(true);
                            }}
                            className="btn-ghost px-2 py-1 text-[10px]"
                          >
                            <Settings2 className="h-3 w-3 text-cyan-glow" /> Configure
                          </button>
                          {!r.is_builtin && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteRule(r)}
                              className="btn-ghost px-2 py-1 text-[10px] text-rose-glow"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* Rule Configuration & Creation Modal */}
      <RuleEditorModal
        open={ruleModalOpen}
        mode={ruleModalMode}
        rule={editingRule}
        authHeaders={authHeaders}
        onClose={() => setRuleModalOpen(false)}
        onSaved={(msg) => {
          pushToast({ tone: "success", title: "Detection Rule Saved", detail: msg });
          refetchRules();
          refetchStats();
          refresh();
        }}
        onError={(msg) => pushToast({ tone: "error", title: "Rule Save Failed", detail: msg })}
      />

      {/* Event Bus Ingestion Test Modal */}
      <Modal
        open={ingestOpen}
        title="Dispatch Synthetic Event to Central Event Engine"
        subtitle="Publishes a synthetic telemetry event onto SharedEventBus to exercise enabled rules, behavioral ML, correlation, risk scoring, and duplicate suppression live."
        onClose={() => setIngestOpen(false)}
      >
        <form onSubmit={submitBusTestEvent} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="ingSrc">Source Asset Code</label>
              <input id="ingSrc" className="input font-mono text-xs" value={ingestForm.node_code} onChange={(e) => setIngestForm({ ...ingestForm, node_code: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="ingDst">Destination Asset Code</label>
              <input id="ingDst" className="input font-mono text-xs" value={ingestForm.destination_node_code} onChange={(e) => setIngestForm({ ...ingestForm, destination_node_code: e.target.value })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="ingAuth">auth_failures</label>
              <input id="ingAuth" type="number" className="input font-mono text-xs" value={ingestForm.auth_failures} onChange={(e) => setIngestForm({ ...ingestForm, auth_failures: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label" htmlFor="ingConn">connection_frequency</label>
              <input id="ingConn" type="number" className="input font-mono text-xs" value={ingestForm.connection_frequency} onChange={(e) => setIngestForm({ ...ingestForm, connection_frequency: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label" htmlFor="ingRatio">bytes_out_ratio (0-1)</label>
              <input id="ingRatio" type="number" step="0.05" max={1} min={0} className="input font-mono text-xs" value={ingestForm.bytes_out_ratio} onChange={(e) => setIngestForm({ ...ingestForm, bytes_out_ratio: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label" htmlFor="ingCpu">cpu_utilization (%)</label>
              <input id="ingCpu" type="number" max={100} min={0} className="input font-mono text-xs" value={ingestForm.cpu_utilization} onChange={(e) => setIngestForm({ ...ingestForm, cpu_utilization: Number(e.target.value) })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost" onClick={() => setIngestOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busyId === "ingest"}>
              <GitBranch className="h-3.5 w-3.5" /> {busyId === "ingest" ? "Dispatching..." : "Publish onto SharedEventBus"}
            </button>
          </div>
        </form>
      </Modal>
      <div className="mt-4">
        <PageCinematicStrip
          title="Detection Powers & FX"
          actions={[
            { kind: "xray", label: "X-Ray Vision" },
            { kind: "experience", id: "scanner", label: "Holographic Threat Scanner" },
            { kind: "shield", label: "Defense Shield" },
          ]}
        />
      </div>
    </div>
  );
}
