"use client";

import { useMemo, useState } from "react";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";
import Link from "next/link";
import { BrainCircuit, FileDown, MessageSquarePlus, RefreshCw, Search, ShieldAlert, UserCheck } from "lucide-react";
import { analystTokenHeader, apiGet, apiPatch, apiPost, ApiError } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  PaginationBar,
  Panel,
  Tabs,
  UnauthorizedState,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type {
  Paginated,
  Phase5Assessment,
  Phase5IncidentDetail,
  Phase5IncidentStatus,
  Phase5IncidentSummary,
  SecurityIncident,
  UnifiedIncidentItem,
} from "@/types/sentinel";

const P5_ALLOWED_TRANSITIONS: Record<Phase5IncidentStatus, Phase5IncidentStatus[]> = {
  NEW: ["TRIAGED", "INVESTIGATING", "CLOSED"],
  TRIAGED: ["INVESTIGATING", "CONTAINMENT_PENDING", "RESOLVED", "CLOSED"],
  INVESTIGATING: ["CONTAINMENT_PENDING", "RESOLVED", "CLOSED"],
  CONTAINMENT_PENDING: ["CONTAINED", "INVESTIGATING", "RESOLVED"],
  CONTAINED: ["RECOVERY", "RESOLVED"],
  RECOVERY: ["RESOLVED", "CONTAINED"],
  RESOLVED: ["CLOSED", "INVESTIGATING"],
  CLOSED: [],
};

const P5_STATUSES: Phase5IncidentStatus[] = [
  "NEW",
  "TRIAGED",
  "INVESTIGATING",
  "CONTAINMENT_PENDING",
  "CONTAINED",
  "RECOVERY",
  "RESOLVED",
  "CLOSED",
];

const LEGACY_STATUSES = ["", "open", "investigating", "contained", "recovered", "dismissed"];
const SEVERITIES = ["", "LOW", "MEDIUM", "HIGH", "CRITICAL"];

export default function IncidentsPage() {
  const { analystToken, authRequired, setAuthModalOpen, refreshToken, refresh, pushToast } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const canAccessProtected = Boolean(analystToken || !authRequired);

  const [mode, setMode] = useState<"phase5" | "unified" | "legacy">("phase5");

  // Phase 5 state
  const [p5Status, setP5Status] = useState("");
  const [p5Severity, setP5Severity] = useState("");
  const [p5Search, setP5Search] = useState("");
  const [p5Page, setP5Page] = useState(1);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [p5Note, setP5Note] = useState("");
  const [p5Assignee, setP5Assignee] = useState("");
  const [confirmTransition, setConfirmTransition] = useState<Phase5IncidentStatus | null>(null);
  const [latestAssessment, setLatestAssessment] = useState<Phase5Assessment | null>(null);
  const [busy, setBusy] = useState(false);

  // Legacy Phase 1 state
  const [legacyStatus, setLegacyStatus] = useState("");
  const [legacySeverity, setLegacySeverity] = useState("");
  const [selectedLegacy, setSelectedLegacy] = useState<SecurityIncident | null>(null);
  const [legacyDecision, setLegacyDecision] = useState("");

  const {
    data: p5List,
    loading: p5Loading,
    error: p5Error,
    errorStatus: p5ErrStatus,
    refetch: refetchP5,
  } = useApi<Paginated<Phase5IncidentSummary>>(
    mode === "phase5" && canAccessProtected ? "threat-intel/incidents" : null,
    { status: p5Status || undefined, severity: p5Severity || undefined, page: p5Page, page_size: 25 },
    refreshToken,
    authHeaders,
  );

  const {
    data: p5Detail,
    loading: p5DetailLoading,
    refetch: refetchP5Detail,
  } = useApi<Phase5IncidentDetail>(
    selectedUid && canAccessProtected ? `threat-intel/incidents/${selectedUid}` : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const {
    data: unifiedList,
    loading: unifiedLoading,
  } = useApi<Paginated<UnifiedIncidentItem>>(
    mode === "unified" ? "incidents/unified" : null,
    { page_size: 40 },
    refreshToken,
  );

  const {
    data: legacyList,
    loading: legacyLoading,
    error: legacyError,
    refetch: refetchLegacy,
  } = useApi<Paginated<SecurityIncident>>(
    mode === "legacy" ? "incidents" : null,
    { status: legacyStatus || undefined, severity: legacySeverity || undefined, page_size: 50 },
    refreshToken,
  );

  const filteredP5 = useMemo(() => {
    if (!p5List?.items) return [];
    const q = p5Search.trim().toLowerCase();
    if (!q) return p5List.items;
    return p5List.items.filter(
      (i) =>
        i.incident_uid.toLowerCase().includes(q) ||
        i.title.toLowerCase().includes(q) ||
        (i.assigned_to ?? "").toLowerCase().includes(q),
    );
  }, [p5List, p5Search]);

  async function applyP5Transition(targetStatus: Phase5IncidentStatus) {
    if (!selectedUid) return;
    setBusy(true);
    try {
      await apiPost(
        `threat-intel/incidents/${selectedUid}/transition`,
        { new_status: targetStatus, note: p5Note.trim() || undefined },
        authHeaders,
      );
      pushToast({ tone: "success", title: "Incident transitioned", detail: `${selectedUid} → ${targetStatus}` });
      setConfirmTransition(null);
      setP5Note("");
      refresh();
      refetchP5();
      refetchP5Detail();
    } catch (err) {
      pushToast({ tone: "error", title: "Transition rejected", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function handleP5AddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUid || !p5Note.trim()) return;
    setBusy(true);
    try {
      await apiPost(`threat-intel/incidents/${selectedUid}/notes`, { note: p5Note.trim() }, authHeaders);
      setP5Note("");
      pushToast({ tone: "success", title: "Analyst note recorded" });
      refetchP5Detail();
    } catch (err) {
      pushToast({ tone: "error", title: "Failed to add note", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function handleP5Assign(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUid || !p5Assignee.trim()) return;
    setBusy(true);
    try {
      await apiPost(
        `threat-intel/incidents/${selectedUid}/assign`,
        { assigned_to: p5Assignee.trim() },
        authHeaders,
      );
      setP5Assignee("");
      pushToast({ tone: "success", title: "Incident assigned" });
      refetchP5();
      refetchP5Detail();
    } catch (err) {
      pushToast({ tone: "error", title: "Assignment failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function handleP5Assess() {
    if (!selectedUid) return;
    setBusy(true);
    try {
      const asm = await apiPost<Phase5Assessment>(`threat-intel/incidents/${selectedUid}/assess`, {}, authHeaders);
      setLatestAssessment(asm);
      pushToast({ tone: "info", title: "Deterministic assessment generated", detail: `Priority ${asm.priority} · Risk ${asm.risk_score}` });
    } catch (err) {
      pushToast({ tone: "error", title: "Assessment failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function handleExportReport() {
    if (!selectedUid) return;
    try {
      const report = await apiGet<Record<string, unknown>>(
        `threat-intel/incidents/${selectedUid}/report`,
        undefined,
        undefined,
        authHeaders,
      );
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${selectedUid}-report.json`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast({ tone: "success", title: "Incident report exported", detail: `${selectedUid}-report.json` });
    } catch (err) {
      pushToast({ tone: "error", title: "Export failed", detail: err instanceof ApiError ? err.detail : "Error" });
    }
  }

  async function patchLegacyIncident(id: number, payload: { status?: string; analyst_decision?: string }) {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusy(true);
    try {
      const updated = await apiPatch<SecurityIncident>(`incidents/${id}`, payload, authHeaders);
      setSelectedLegacy(updated);
      setLegacyDecision("");
      refresh();
      refetchLegacy();
      pushToast({ tone: "success", title: "Legacy incident updated" });
    } catch (err) {
      pushToast({ tone: "error", title: "Update failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(false);
    }
  }

  const validNextStates = p5Detail ? P5_ALLOWED_TRANSITIONS[p5Detail.status] ?? [] : [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SECTOR 04 / INCIDENT MANAGEMENT CENTRE"
        title="Incident Command"
        description="Investigate correlated Phase 5 security incidents, enforce validated lifecycle transitions, inspect evidence and timelines, and review deterministic threat assessments."
        action={
          <>
            <Tabs
              active={mode}
              onChange={(id) => setMode(id as "phase5" | "unified" | "legacy")}
              tabs={[
                { id: "phase5", label: "Phase 5 Incidents" },
                { id: "unified", label: "Unified Sync View" },
                { id: "legacy", label: "Phase 1 Queue" },
              ]}
            />
            <Link href="/response" className="btn-primary">
              <ShieldAlert className="h-3.5 w-3.5" /> Defensive Response
            </Link>
          </>
        }
      />

      {mode === "phase5" ? (
        !canAccessProtected || p5ErrStatus === 401 || p5ErrStatus === 403 || p5ErrStatus === 503 ? (
          <UnauthorizedState
            message={p5Error ?? "Phase 5 Incident endpoints require a valid X-Analyst-Token."}
            onAuthenticate={() => setAuthModalOpen(true)}
          />
        ) : (
          <Panel
            title="Phase 5 Incident Queue"
            subtitle="Strict lifecycle: NEW → TRIAGED → INVESTIGATING → CONTAINMENT_PENDING → CONTAINED → RECOVERY → RESOLVED → CLOSED"
            bodyClassName="p-0"
            action={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
                  <input
                    value={p5Search}
                    onChange={(e) => setP5Search(e.target.value)}
                    placeholder="Search UID, title, assignee..."
                    className="input w-44 py-1.5 pl-8 text-xs"
                  />
                </div>
                <select
                  value={p5Status}
                  onChange={(e) => {
                    setP5Status(e.target.value);
                    setP5Page(1);
                  }}
                  className="input w-40 py-1.5 text-xs"
                >
                  <option value="">All statuses</option>
                  {P5_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select
                  value={p5Severity}
                  onChange={(e) => {
                    setP5Severity(e.target.value);
                    setP5Page(1);
                  }}
                  className="input w-32 py-1.5 text-xs"
                >
                  {SEVERITIES.map((s) => (
                    <option key={s || "all"} value={s}>
                      {s || "All severities"}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={refetchP5}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            }
          >
            {p5Loading && !p5List ? (
              <LoadingState />
            ) : p5Error ? (
              <ErrorState message={p5Error} onRetry={refetchP5} />
            ) : filteredP5.length === 0 ? (
              <EmptyState message="No Phase 5 incidents match the current filters." />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                      <tr>
                        <th className="px-4 py-2.5">Incident UID</th>
                        <th className="px-4 py-2.5">Title</th>
                        <th className="px-4 py-2.5">Severity / Priority</th>
                        <th className="px-4 py-2.5">Risk</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5">Assigned</th>
                        <th className="px-4 py-2.5">Created</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {filteredP5.map((inc) => (
                        <tr
                          key={inc.incident_uid}
                          onClick={() => {
                            setSelectedUid(inc.incident_uid);
                            setLatestAssessment(null);
                          }}
                          className="cursor-pointer transition hover:bg-elevated/40"
                        >
                          <td className="px-4 py-2.5 font-mono text-cyan-glow">{inc.incident_uid}</td>
                          <td className="max-w-xs truncate px-4 py-2.5 font-medium text-ice">{inc.title}</td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <Badge value={inc.severity} />
                              <span className="font-mono text-[11px] text-muted">{inc.priority}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-ice">{formatNumber(inc.risk_score, 1)}</td>
                          <td className="px-4 py-2.5">
                            <Badge value={inc.status} />
                          </td>
                          <td className="px-4 py-2.5 font-mono text-muted">{inc.assigned_to ?? "unassigned"}</td>
                          <td className="px-4 py-2.5 text-muted">{formatTime(inc.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {p5List && (
                  <PaginationBar
                    page={p5List.pagination.page}
                    pages={p5List.pagination.pages}
                    total={p5List.pagination.total}
                    onPageChange={setP5Page}
                  />
                )}
              </>
            )}
          </Panel>
        )
      ) : mode === "unified" ? (
        <Panel
          title="Unified Synchronized Incident Graph"
          subtitle="Bidirectionally synchronized Phase 5 enterprise incidents and Phase 1 detection incidents"
          bodyClassName="p-0"
        >
          {unifiedLoading && !unifiedList ? (
            <LoadingState label="Synchronizing unified incidents..." />
          ) : !unifiedList || unifiedList.items.length === 0 ? (
            <EmptyState message="No unified incidents recorded." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-4 py-2.5">Phase 5 UID</th>
                    <th className="px-4 py-2.5">Phase 1 Link</th>
                    <th className="px-4 py-2.5">Title</th>
                    <th className="px-4 py-2.5">Asset</th>
                    <th className="px-4 py-2.5">Priority / Risk</th>
                    <th className="px-4 py-2.5">Sync Status</th>
                    <th className="px-4 py-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {unifiedList.items.map((u) => (
                    <tr key={u.id} className="hover:bg-elevated/30">
                      <td className="px-4 py-2.5 font-mono text-cyan-glow">{u.incident_uid}</td>
                      <td className="px-4 py-2.5 font-mono text-muted">{u.legacy_incident_uid ?? "—"}</td>
                      <td className="px-4 py-2.5 text-ice">{u.title}</td>
                      <td className="px-4 py-2.5 font-mono text-amber-glow">{u.node_code ?? "—"}</td>
                      <td className="px-4 py-2.5 font-mono">
                        <Badge value={u.severity} label={`${u.priority} · ${formatNumber(u.risk_score, 1)}`} />
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge value={u.status} />
                      </td>
                      <td className="px-4 py-2.5">
                        {u.legacy_incident_id && (
                          <Link href={`/intelligence?incident=${u.legacy_incident_id}`} className="btn-ghost px-2 py-1 text-[10px]">
                            <BrainCircuit className="h-3 w-3 text-cyan-glow" /> Investigate
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Panel
            title="Phase 1 Incident Queue"
            className="xl:col-span-2"
            bodyClassName="p-0"
            action={
              <div className="flex gap-2">
                <select value={legacyStatus} onChange={(e) => setLegacyStatus(e.target.value)} className="input w-32 text-[11px]">
                  {LEGACY_STATUSES.map((s) => (
                    <option key={s || "all"} value={s}>
                      {s || "All statuses"}
                    </option>
                  ))}
                </select>
                <select value={legacySeverity} onChange={(e) => setLegacySeverity(e.target.value)} className="input w-32 text-[11px]">
                  {SEVERITIES.map((s) => (
                    <option key={s || "all"} value={s}>
                      {s || "All severities"}
                    </option>
                  ))}
                </select>
              </div>
            }
          >
            {legacyLoading && !legacyList ? (
              <LoadingState />
            ) : legacyError ? (
              <ErrorState message={legacyError} onRetry={refetchLegacy} />
            ) : !legacyList || legacyList.items.length === 0 ? (
              <EmptyState message="No legacy incidents found." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-4 py-2.5">UID</th>
                      <th className="px-4 py-2.5">Title</th>
                      <th className="px-4 py-2.5">Node</th>
                      <th className="px-4 py-2.5">Severity</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {legacyList.items.map((inc) => (
                      <tr
                        key={inc.id}
                        onClick={() => setSelectedLegacy(inc)}
                        className="cursor-pointer hover:bg-elevated/30"
                      >
                        <td className="px-4 py-2.5 font-mono text-cyan-glow">{inc.incident_uid}</td>
                        <td className="px-4 py-2.5 text-ice">{inc.title}</td>
                        <td className="px-4 py-2.5 font-mono text-muted">{inc.node_code}</td>
                        <td className="px-4 py-2.5">
                          <Badge value={inc.severity} />
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge value={inc.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="Legacy Incident Detail" subtitle={selectedLegacy?.incident_uid ?? "Select an incident"}>
            {!selectedLegacy ? (
              <EmptyState message="Select a Phase 1 incident to triage." />
            ) : (
              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <Badge value={selectedLegacy.status} />
                  <Badge value={selectedLegacy.severity} />
                </div>
                <p className="font-semibold text-ice">{selectedLegacy.title}</p>
                <input
                  value={legacyDecision}
                  onChange={(e) => setLegacyDecision(e.target.value)}
                  placeholder="Analyst decision note..."
                  className="input text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn-primary px-2.5 py-1 text-[11px]"
                    disabled={busy}
                    onClick={() =>
                      patchLegacyIncident(selectedLegacy.id, {
                        status: "investigating",
                        analyst_decision: legacyDecision || undefined,
                      })
                    }
                  >
                    Mark Investigating
                  </button>
                  <button
                    type="button"
                    className="btn-ghost px-2.5 py-1 text-[11px]"
                    disabled={busy}
                    onClick={() =>
                      patchLegacyIncident(selectedLegacy.id, {
                        status: "dismissed",
                        analyst_decision: legacyDecision || "False positive",
                      })
                    }
                  >
                    Dismiss
                  </button>
                </div>
                <Link href={`/intelligence?incident=${selectedLegacy.id}`} className="btn-ghost w-full">
                  Open in AI Intelligence <BrainCircuit className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}
          </Panel>
        </div>
      )}

      <Drawer
        open={Boolean(selectedUid)}
        title={p5Detail?.title ?? "Incident Investigation"}
        subtitle={selectedUid ?? undefined}
        onClose={() => setSelectedUid(null)}
      >
        {p5DetailLoading && !p5Detail ? (
          <LoadingState label="Loading Phase 5 incident details..." />
        ) : p5Detail ? (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge value={p5Detail.status} />
                <Badge value={p5Detail.severity} />
                <span className="font-mono text-muted">{p5Detail.priority} · Risk {formatNumber(p5Detail.risk_score, 1)}</span>
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn-primary px-2.5 py-1 text-[11px]" disabled={busy} onClick={handleP5Assess}>
                  <BrainCircuit className="h-3.5 w-3.5" /> Assess
                </button>
                <button type="button" className="btn-ghost px-2.5 py-1 text-[11px]" onClick={handleExportReport}>
                  <FileDown className="h-3.5 w-3.5" /> Export JSON
                </button>
              </div>
            </div>

            <p className="leading-relaxed text-ice/90">{p5Detail.description || "No description provided."}</p>

            <div>
              <p className="label">Valid Lifecycle Transitions</p>
              {validNextStates.length === 0 ? (
                <p className="text-[11px] text-muted">Incident is CLOSED; no further transitions permitted.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {validNextStates.map((next) => (
                    <button
                      key={next}
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmTransition(next)}
                      className="btn-ghost px-2.5 py-1 text-[11px]"
                    >
                      → {next}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleP5Assign} className="flex gap-2">
              <input
                value={p5Assignee}
                onChange={(e) => setP5Assignee(e.target.value)}
                placeholder={p5Detail.assigned_to ? `Assigned: ${p5Detail.assigned_to}` : "Assign analyst..."}
                className="input flex-1 py-1.5 text-xs"
              />
              <button type="submit" className="btn-ghost px-3 py-1.5 text-xs" disabled={busy || !p5Assignee.trim()}>
                <UserCheck className="h-3.5 w-3.5" /> Assign
              </button>
            </form>

            <form onSubmit={handleP5AddNote} className="flex gap-2">
              <input
                value={p5Note}
                onChange={(e) => setP5Note(e.target.value)}
                placeholder="Add analyst investigation note..."
                className="input flex-1 py-1.5 text-xs"
              />
              <button type="submit" className="btn-primary px-3 py-1.5 text-xs" disabled={busy || !p5Note.trim()}>
                <MessageSquarePlus className="h-3.5 w-3.5" /> Add Note
              </button>
            </form>

            {latestAssessment && (
              <div className="rounded-lg border border-cyan-glow/30 bg-cyan-glow/5 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold text-cyan-glow">
                    {latestAssessment.assessment_uid} (Deterministic · LLM={String(latestAssessment.llm_used)})
                  </span>
                  <span className="font-mono text-[11px] text-ice">Conf: {formatNumber(latestAssessment.confidence, 2)}</span>
                </div>
                <p className="mt-1.5 text-ice/90">{latestAssessment.summary}</p>
                {latestAssessment.missing_evidence.length > 0 && (
                  <ul className="mt-2 list-disc pl-4 text-[11px] text-amber-glow">
                    {latestAssessment.missing_evidence.map((m, idx) => (
                      <li key={idx}>{m}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div>
              <p className="label">Evidence ({p5Detail.evidence.length})</p>
              <pre className="max-h-40 overflow-auto rounded-lg border border-border bg-void/60 p-3 font-mono text-[10px] text-muted">
                {JSON.stringify(p5Detail.evidence, null, 2)}
              </pre>
            </div>

            <div>
              <p className="label">Analyst Notes ({p5Detail.notes.length})</p>
              {p5Detail.notes.length === 0 ? (
                <p className="text-[11px] text-muted">No analyst notes yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {p5Detail.notes.map((n, idx) => (
                    <div key={idx} className="rounded border border-border bg-void/50 p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-cyan-glow">{n.author ?? n.actor ?? "analyst"}</span>
                        {(n.created_at || n.timestamp) && (
                          <span className="font-mono text-[10px] text-muted">{formatTime(n.created_at ?? n.timestamp)}</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-ice/90">{n.note}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="label">Timeline ({p5Detail.timeline.length})</p>
              <div className="space-y-1.5">
                {p5Detail.timeline.map((t, idx) => (
                  <div key={idx} className="flex items-start justify-between gap-2 rounded border border-border/60 bg-void/40 px-2.5 py-1.5">
                    <div>
                      <span className="font-mono text-[10px] text-cyan-glow">{t.event_type ?? "event"}</span>
                      <p className="text-[11px] text-ice/90">{t.message}</p>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted">{formatTime(t.timestamp)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={Boolean(confirmTransition)}
        title={`Transition Incident to ${confirmTransition}`}
        description={`Confirm moving ${selectedUid} from ${p5Detail?.status} to ${confirmTransition}?`}
        confirmLabel={`Transition to ${confirmTransition}`}
        tone={confirmTransition === "CLOSED" ? "danger" : "primary"}
        busy={busy}
        onConfirm={() => confirmTransition && applyP5Transition(confirmTransition)}
        onCancel={() => setConfirmTransition(null)}
      />
      <div className="mt-4">
        <PageCinematicStrip
          title="Incident Command FX"
          actions={[
            { kind: "experience", id: "timeline", label: "Timeline Divergence" },
            { kind: "zero-hour", label: "Zero Hour" },
            { kind: "shield", label: "Defense Shield" },
          ]}
        />
      </div>
    </div>
  );
}
