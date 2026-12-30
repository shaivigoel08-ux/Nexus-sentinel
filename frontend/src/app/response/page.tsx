"use client";

import { useMemo, useState } from "react";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";
import {
  Activity,
  CheckCircle2,
  Layers,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { analystTokenHeader, apiDelete, apiPatch, apiPost, ApiError } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import { PlaybookModal } from "@/components/soar/PlaybookModal";
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  Modal,
  PageHeader,
  PaginationBar,
  Panel,
  Tabs,
  UnauthorizedState,
  formatTime,
} from "@/components/ui";
import type {
  Paginated,
  Phase5AuditEvent,
  Phase5EffectivenessMetrics,
  Phase5IncidentSummary,
  Phase5ResponseExecution,
  SoarPlaybook,
  SoarPlaybookRun,
  SoarSandboxControl,
} from "@/types/sentinel";

interface CatalogueSpec {
  label?: string;
  risk_level: string;
  requires_approval?: boolean;
  target_hint?: string;
  description: string;
  consequences?: string;
  simulated_only: boolean;
}

export default function DefensiveResponsePage() {
  const { analystToken, authRequired, setAuthModalOpen, refreshToken, refresh, pushToast } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const canAccessProtected = Boolean(analystToken || !authRequired);

  const [tab, setTab] = useState("executions");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);
  const [selectedExeUid, setSelectedExeUid] = useState<string | null>(null);

  const [confirmAction, setConfirmAction] = useState<{
    kind: "approve" | "reject" | "rollback" | "queue_action" | "trigger_playbook" | "rollback_run";
    exe?: Phase5ResponseExecution;
    playbook?: SoarPlaybook;
    run?: SoarPlaybookRun;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const [requestOpen, setRequestOpen] = useState(false);
  const [reqIncidentId, setReqIncidentId] = useState("");
  const [reqActionType, setReqActionType] = useState("isolate_node");
  const [reqTargetRef, setReqTargetRef] = useState("");
  const [reqPort, setReqPort] = useState("443");
  const [reqIdemKey, setReqIdemKey] = useState("");

  const [pbModalOpen, setPbModalOpen] = useState(false);
  const [pbModalMode, setPbModalMode] = useState<"create" | "edit">("create");
  const [editingPb, setEditingPb] = useState<SoarPlaybook | null>(null);

  const [triggerPbTarget, setTriggerPbTarget] = useState<SoarPlaybook | null>(null);
  const [triggerIncidentId, setTriggerIncidentId] = useState("");

  const {
    data: executions,
    loading: execLoading,
    error: execError,
    errorStatus: execStatus,
    refetch: refetchExec,
  } = useApi<Paginated<Phase5ResponseExecution>>(
    canAccessProtected ? "threat-intel/response/executions" : null,
    { status: statusFilter || undefined, page, page_size: 25 },
    refreshToken,
    authHeaders,
  );

  const { data: catalogue } = useApi<{ actions: Record<string, CatalogueSpec>; simulated_only: boolean }>(
    canAccessProtected ? "threat-intel/response/catalogue" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const { data: playbooksData, refetch: refetchPlaybooks } = useApi<{ items: SoarPlaybook[] }>(
    canAccessProtected ? "soar/playbooks" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const { data: runsData, refetch: refetchRuns } = useApi<{ items: SoarPlaybookRun[] }>(
    canAccessProtected ? "soar/playbook-runs" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const { data: controlsData, refetch: refetchControls } = useApi<{ items: SoarSandboxControl[] }>(
    canAccessProtected ? "soar/controls" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const { data: effectiveness } = useApi<Phase5EffectivenessMetrics>(
    canAccessProtected ? "threat-intel/effectiveness" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const { data: incidents } = useApi<Paginated<Phase5IncidentSummary>>(
    canAccessProtected ? "threat-intel/incidents" : null,
    { page_size: 50 },
    refreshToken,
    authHeaders,
  );

  const { data: auditEvents, loading: auditLoading } = useApi<Paginated<Phase5AuditEvent>>(
    canAccessProtected ? "threat-intel/audit" : null,
    { page: auditPage, page_size: 25 },
    refreshToken,
    authHeaders,
  );

  const exeItems = useMemo(() => executions?.items ?? [], [executions]);
  const selectedExe = useMemo(() => {
    if (exeItems.length === 0) return null;
    return exeItems.find((e) => e.execution_uid === selectedExeUid) ?? exeItems[0];
  }, [exeItems, selectedExeUid]);

  const availableActionKeys = useMemo(
    () =>
      catalogue?.actions
        ? Object.keys(catalogue.actions)
        : [
            "isolate_node",
            "block_connection",
            "disable_account",
            "quarantine_file",
            "apply_firewall_rule",
            "revoke_session",
            "restore_asset",
            "quarantine_asset",
            "increase_monitoring",
            "block_ioc",
            "denylist_ioc",
          ],
    [catalogue],
  );

  function refreshAll() {
    refresh();
    refetchExec();
    refetchPlaybooks();
    refetchRuns();
    refetchControls();
  }

  async function executeDecision() {
    if (!confirmAction) return;
    setBusy(true);
    try {
      if (confirmAction.kind === "queue_action") {
        const res = await apiPost<{ created: boolean; execution_uid: string; status: string }>(
          "threat-intel/response/request",
          {
            incident_id: Number(reqIncidentId),
            action_type: reqActionType,
            target_ref: reqTargetRef.trim(),
            idempotency_key: reqIdemKey.trim() || `ui-${Date.now()}`,
            parameters: reqActionType === "apply_firewall_rule" ? { port: Number(reqPort || 443), protocol: "HTTPS" } : {},
          },
          authHeaders,
        );
        pushToast({
          tone: "success",
          title: res.created ? "Simulated defensive action queued" : "Existing idempotent request returned",
          detail: `${res.execution_uid} (${res.status})`,
        });
        setRequestOpen(false);
        setReqTargetRef("");
        setReqIdemKey("");
        setSelectedExeUid(res.execution_uid);
      } else if (confirmAction.kind === "trigger_playbook" && confirmAction.playbook) {
        const run = await apiPost<SoarPlaybookRun>(
          `soar/playbooks/${encodeURIComponent(confirmAction.playbook.playbook_uid)}/execute`,
          { incident_id: Number(triggerIncidentId) },
          authHeaders,
        );
        pushToast({
          tone: run.status === "PARTIAL_FAILURE" || run.status === "ROLLED_BACK" ? "warning" : "success",
          title: `Playbook Run ${run.run_uid}: ${run.status}`,
          detail: `${run.execution_uids.length} defensive step(s) dispatched.`,
        });
        setTriggerPbTarget(null);
      } else if (confirmAction.kind === "rollback_run" && confirmAction.run) {
        const rb = await apiPost<{ status: string; rolled_back_executions: string[] }>(
          `soar/playbook-runs/${encodeURIComponent(confirmAction.run.run_uid)}/rollback`,
          { reason: "Analyst initiated playbook run rollback via SOAR Console" },
          authHeaders,
        );
        pushToast({
          tone: "success",
          title: `Playbook run ${confirmAction.run.run_uid} rolled back`,
          detail: `${rb.rolled_back_executions.length} executed actions restored.`,
        });
      } else if (confirmAction.exe) {
        const { kind, exe } = confirmAction;
        const res = await apiPost<{ execution_uid: string; status: string; outcome_message?: string }>(
          `threat-intel/response/${exe.execution_uid}/${kind}`,
          { reason: `Analyst ${kind} confirmed via SOAR Orchestrator` },
          authHeaders,
        );
        pushToast({
          tone: res.status === "FAILED" ? "error" : kind === "reject" ? "warning" : "success",
          title: `Simulated action ${res.status}`,
          detail: res.outcome_message ?? `${res.execution_uid} (simulated only)`,
        });
      }
      setConfirmAction(null);
      refreshAll();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "SOAR operation failed",
        detail: err instanceof ApiError ? err.detail : "Unexpected error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function togglePlaybookEnabled(pb: SoarPlaybook) {
    setBusy(true);
    try {
      await apiPatch<SoarPlaybook>(
        `soar/playbooks/${encodeURIComponent(pb.playbook_uid)}`,
        { enabled: !pb.enabled },
        authHeaders,
      );
      pushToast({
        tone: "success",
        title: !pb.enabled ? "Playbook enabled" : "Playbook disabled",
        detail: `${pb.name} (${pb.playbook_uid})`,
      });
      refreshAll();
    } catch (err) {
      pushToast({ tone: "error", title: "Toggle failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePlaybook(pb: SoarPlaybook) {
    setBusy(true);
    try {
      await apiDelete(`soar/playbooks/${encodeURIComponent(pb.playbook_uid)}`, authHeaders);
      pushToast({ tone: "success", title: "Custom playbook deleted", detail: pb.playbook_uid });
      refreshAll();
    } catch (err) {
      pushToast({ tone: "error", title: "Delete failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(false);
    }
  }

  if (!canAccessProtected || execStatus === 401 || execStatus === 403 || execStatus === 503) {
    return (
      <div>
        <PageHeader
          eyebrow="SECTOR 06 / SOAR ORCHESTRATION ENGINE"
          title="Simulated Defensive Response & SOAR"
          description="Permission-gated simulated defensive actions, automated playbooks, execution verification timelines, and rollback."
        />
        <UnauthorizedState
          message={execError ?? "SOAR and Defensive Response endpoints require a valid X-Analyst-Token."}
          onAuthenticate={() => setAuthModalOpen(true)}
        />
      </div>
    );
  }

  const byStatus = effectiveness?.executions_by_status ?? {};
  const activeControlsCount = (controlsData?.items ?? []).filter((c) => c.status === "ACTIVE").length;
  const playbooks = playbooksData?.items ?? [];
  const runs = runsData?.items ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SECTOR 06 / SOAR ORCHESTRATION & RESPONSE"
        title="Security Orchestration, Automation & Response"
        description="Execute validated, approval-gated simulated defensive controls across endpoints, connections, accounts, files, firewall rules, and sessions with full state diffs, alert/incident sync, automated playbooks, and rollback."
        action={
          <>
            <button type="button" className="btn-ghost" onClick={refreshAll}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setPbModalMode("create");
                setEditingPb(null);
                setPbModalOpen(true);
              }}
            >
              <Layers className="h-3.5 w-3.5 text-cyan-glow" /> New Playbook
            </button>
            <button type="button" className="btn-primary" onClick={() => setRequestOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Request Simulated Action
            </button>
          </>
        }
      />

      <div className="rounded-lg border border-amber-glow/35 bg-amber-glow/10 px-4 py-3 text-xs text-amber-glow">
        <ShieldAlert className="mr-2 inline h-4 w-4" />
        <strong>SIMULATED ONLY:</strong> All defensive actions, firewall policies, account lockouts, file quarantines, and session revocations operate strictly inside the synthetic sandbox and are never reported as succeeding unless state verification confirms success.
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard label="Pending Approvals" value={byStatus.PENDING_APPROVAL ?? 0} hint="High-impact gate" tone="amber" icon={<ShieldAlert className="h-4 w-4" />} />
        <KpiCard label="Simulated Executed" value={byStatus.SIMULATED_EXECUTED ?? 0} hint="Verified sandbox mutations" tone="emerald" icon={<ShieldCheck className="h-4 w-4" />} />
        <KpiCard label="Failed / Rejected" value={(byStatus.FAILED ?? 0) + (byStatus.REJECTED ?? 0)} hint={`${byStatus.ROLLED_BACK ?? 0} rolled back`} tone="rose" icon={<XCircle className="h-4 w-4" />} />
        <KpiCard label="Automated Playbooks" value={`${playbooks.filter((p) => p.enabled).length} / ${playbooks.length}`} hint={`${runs.length} playbook runs`} tone="cyan" icon={<Activity className="h-4 w-4" />} />
        <KpiCard label="Active Controls" value={activeControlsCount} hint={`${effectiveness?.audit_event_count ?? 0} audit events`} tone="violet" icon={<CheckCircle2 className="h-4 w-4" />} />
      </div>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "executions", label: "Response Executions", count: executions?.pagination.total },
          { id: "playbooks", label: "Automated Playbooks", count: playbooks.length },
          { id: "controls", label: "Active Sandbox Controls", count: activeControlsCount },
          { id: "catalogue", label: "Simulated Catalogue", count: availableActionKeys.length },
          { id: "audit", label: "Audit Trail", count: auditEvents?.pagination.total },
        ]}
      />

      {tab === "executions" && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <Panel
            title="Response Execution Queue & History"
            subtitle="Target validation, approval gates, sandbox verification, and rollback history"
            className="xl:col-span-7"
            bodyClassName="p-0"
            action={
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="input w-44 py-1.5 text-xs"
              >
                <option value="">All statuses</option>
                <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                <option value="SIMULATED_EXECUTED">SIMULATED_EXECUTED</option>
                <option value="FAILED">FAILED</option>
                <option value="REJECTED">REJECTED</option>
                <option value="ROLLED_BACK">ROLLED_BACK</option>
              </select>
            }
          >
            {execLoading && !executions ? (
              <LoadingState />
            ) : execError ? (
              <ErrorState message={execError} onRetry={refetchExec} />
            ) : !executions || exeItems.length === 0 ? (
              <EmptyState message="No response executions match the current filter." />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                      <tr>
                        <th className="px-3 py-2.5">Execution UID</th>
                        <th className="px-3 py-2.5">Action / Target</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Requested</th>
                        <th className="px-3 py-2.5">Controls</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {exeItems.map((exe) => (
                        <tr
                          key={exe.execution_uid}
                          onClick={() => setSelectedExeUid(exe.execution_uid)}
                          className={`cursor-pointer hover:bg-elevated/30 ${
                            selectedExe?.execution_uid === exe.execution_uid ? "bg-cyan-glow/10" : ""
                          }`}
                        >
                          <td className="px-3 py-2.5">
                            <span className="font-mono text-cyan-glow">{exe.execution_uid}</span>
                            {exe.playbook_run_uid && (
                              <span className="block font-mono text-[9px] text-amber-glow">{exe.playbook_run_uid}</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-mono text-ice">{exe.action_type}</span>
                            <span className="block font-mono text-[10px] text-muted">{exe.target_ref}</span>
                          </td>
                          <td className="px-3 py-2.5"><Badge value={exe.status} /></td>
                          <td className="px-3 py-2.5 text-[10px] text-muted">{formatTime(exe.requested_at)}</td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
                              {exe.status === "PENDING_APPROVAL" && (
                                <>
                                  <button
                                    type="button"
                                    className="btn-success px-2 py-1 text-[10px]"
                                    onClick={() => setConfirmAction({ kind: "approve", exe })}
                                  >
                                    <CheckCircle2 className="h-3 w-3" /> Approve
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-danger px-2 py-1 text-[10px]"
                                    onClick={() => setConfirmAction({ kind: "reject", exe })}
                                  >
                                    <XCircle className="h-3 w-3" /> Reject
                                  </button>
                                </>
                              )}
                              {exe.status === "SIMULATED_EXECUTED" && (
                                <button
                                  type="button"
                                  className="btn-ghost px-2 py-1 text-[10px]"
                                  onClick={() => setConfirmAction({ kind: "rollback", exe })}
                                >
                                  <RotateCcw className="h-3 w-3" /> Rollback
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  page={executions.pagination.page}
                  pages={executions.pagination.pages}
                  total={executions.pagination.total}
                  onPageChange={setPage}
                />
              </>
            )}
          </Panel>

          {/* Execution Timeline & State Verification Inspector */}
          <Panel
            title="Execution Timeline & Verification"
            subtitle="Step-by-step audit trail, target validation, state diffs, and linked alert/incident updates"
            className="xl:col-span-5"
          >
            {selectedExe ? (
              <div className="space-y-4 text-xs">
                <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2.5">
                  <div>
                    <p className="font-mono text-sm font-semibold text-ice">{selectedExe.execution_uid}</p>
                    <p className="font-mono text-[10px] text-cyan-glow">
                      {selectedExe.action_type} → {selectedExe.target_ref}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {selectedExe.risk_level && <Badge value={selectedExe.risk_level} />}
                    <Badge value={selectedExe.status} />
                  </div>
                </div>

                {selectedExe.outcome_message && (
                  <p
                    className={`rounded-lg border p-2.5 text-[11px] ${
                      selectedExe.status === "FAILED"
                        ? "border-rose-glow/40 bg-rose-glow/10 text-rose-glow"
                        : "border-emerald-glow/30 bg-emerald-glow/10 text-ice/90"
                    }`}
                  >
                    {selectedExe.outcome_message}
                  </p>
                )}

                <div>
                  <p className="label">Orchestration Timeline</p>
                  {(selectedExe.timeline ?? []).length === 0 ? (
                    <p className="text-[11px] text-muted">Timeline queued at {formatTime(selectedExe.requested_at)}.</p>
                  ) : (
                    <div className="space-y-2">
                      {selectedExe.timeline!.map((st, idx) => (
                        <div key={idx} className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold text-ice">{st.step}</span>
                            <Badge value={st.status} />
                          </div>
                          <p className="mt-1 text-[11px] text-ice/80">{st.detail}</p>
                          <p className="mt-0.5 font-mono text-[9px] text-muted">
                            {st.actor} · {formatTime(st.timestamp)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {(selectedExe.state_diff ?? []).length > 0 && (
                  <div>
                    <p className="label">Verified Sandbox State Diff</p>
                    <div className="space-y-1.5 font-mono text-[10px]">
                      {selectedExe.state_diff!.map((sd, i) => (
                        <div key={i} className="rounded border border-border/50 bg-void/60 px-2.5 py-1.5">
                          <span className="text-cyan-glow">{sd.target}</span> · {sd.field}:{" "}
                          <span className="text-muted">{JSON.stringify(sd.before)}</span> →{" "}
                          <span className="text-emerald-glow">{JSON.stringify(sd.after)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(selectedExe.related_alert_uids ?? []).length > 0 && (
                  <div>
                    <p className="label">Synchronized Alerts & Incident #{selectedExe.incident_id}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedExe.related_alert_uids!.map((al) => (
                        <span key={al} className="chip border-cyan-glow/35 bg-cyan-glow/10 font-mono text-[10px] text-cyan-glow">
                          {al}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState message="Select an execution row to inspect its timeline, state diffs, and linked updates." />
            )}
          </Panel>
        </div>
      )}

      {tab === "playbooks" && (
        <div className="space-y-5">
          <Panel
            title="Automated SOAR Playbooks"
            subtitle="Configurable triggers, severity/risk conditions, ordered containment actions, human approvals & auto-rollback"
            bodyClassName="p-0"
            action={
              <button
                type="button"
                className="btn-primary text-xs"
                onClick={() => {
                  setPbModalMode("create");
                  setEditingPb(null);
                  setPbModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> New Playbook
              </button>
            }
          >
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Playbook</th>
                    <th>Trigger Conditions</th>
                    <th>Action Steps</th>
                    <th>Approval & Rollback</th>
                    <th>Runs</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {playbooks.map((pb) => (
                    <tr key={pb.playbook_uid}>
                      <td>
                        <div className="font-semibold text-ice">{pb.name}</div>
                        <div className="font-mono text-[10px] text-cyan-glow">{pb.playbook_uid}</div>
                        <p className="mt-0.5 max-w-xs text-[10px] text-muted">{pb.description}</p>
                      </td>
                      <td className="font-mono text-[10px]">
                        <div>event: {pb.trigger_event_type}</div>
                        {pb.conditions.min_severity && <div>min_severity: {pb.conditions.min_severity}</div>}
                        {pb.conditions.min_risk_score !== undefined && <div>min_risk: {pb.conditions.min_risk_score}</div>}
                      </td>
                      <td className="font-mono text-[10px] text-ice/85">
                        {pb.steps.map((st, idx) => (
                          <div key={idx}>
                            {idx + 1}. {st.action_type} ({st.target_strategy})
                          </div>
                        ))}
                      </td>
                      <td className="font-mono text-[10px]">
                        <Badge value={pb.require_approval ? "PENDING_APPROVAL" : "ACTIVE"} label={pb.require_approval ? "Human Approval" : "Auto-Approve Low"} />
                        <span className="mt-1 block text-muted">{pb.auto_rollback_on_failure ? "Auto-Rollback ON" : "Manual Rollback"}</span>
                      </td>
                      <td className="font-mono text-amber-glow">{pb.runs_count}</td>
                      <td>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void togglePlaybookEnabled(pb)}
                          className={`rounded-md border px-2 py-1 font-mono text-[10px] ${
                            pb.enabled ? "border-emerald-glow/40 bg-emerald-glow/15 text-emerald-glow" : "border-border bg-elevated/60 text-muted"
                          }`}
                        >
                          {pb.enabled ? "ENABLED" : "DISABLED"}
                        </button>
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setTriggerPbTarget(pb);
                              setTriggerIncidentId(String(incidents?.items[0]?.id ?? ""));
                            }}
                            className="btn-primary px-2 py-1 text-[10px]"
                          >
                            <Play className="h-3 w-3" /> Execute
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPbModalMode("edit");
                              setEditingPb(pb);
                              setPbModalOpen(true);
                            }}
                            className="btn-ghost px-2 py-1 text-[10px]"
                          >
                            <Settings2 className="h-3 w-3 text-cyan-glow" />
                          </button>
                          {!pb.is_builtin && (
                            <button type="button" onClick={() => void handleDeletePlaybook(pb)} className="btn-ghost px-2 py-1 text-[10px] text-rose-glow">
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
          </Panel>

          <Panel title="Playbook Execution History" subtitle="Automated & manually triggered SOAR workflow runs with one-click batch rollback" bodyClassName="p-0">
            {runs.length === 0 ? (
              <EmptyState message="No SOAR playbook runs executed yet." />
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Run UID</th>
                      <th>Playbook</th>
                      <th>Target Asset</th>
                      <th>Status</th>
                      <th>Steps</th>
                      <th>Started</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => (
                      <tr key={run.run_uid}>
                        <td className="font-mono text-cyan-glow">{run.run_uid}</td>
                        <td className="text-xs text-ice">{run.playbook_name}</td>
                        <td className="font-mono text-muted">{run.target_node_code ?? "—"}</td>
                        <td><Badge value={run.status} /></td>
                        <td className="font-mono text-[10px]">{run.execution_uids.join(", ") || "—"}</td>
                        <td className="font-mono text-[10px] text-muted">{formatTime(run.started_at)}</td>
                        <td>
                          {run.status !== "ROLLED_BACK" && (
                            <button
                              type="button"
                              onClick={() => setConfirmAction({ kind: "rollback_run", run })}
                              className="btn-ghost px-2 py-1 text-[10px]"
                            >
                              <RotateCcw className="h-3 w-3 text-amber-glow" /> Rollback Run
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === "controls" && (
        <Panel title="Active Simulated Sandbox Controls" subtitle="Accounts disabled, files quarantined, firewall DENY rules, sessions revoked, and blocked connections in effect" bodyClassName="p-0">
          {!controlsData || controlsData.items.length === 0 ? (
            <EmptyState message="No SOAR sandbox controls recorded yet." />
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Control UID</th>
                    <th>Type</th>
                    <th>Target</th>
                    <th>Host Asset</th>
                    <th>Status</th>
                    <th>Execution Ref</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {controlsData.items.map((c) => (
                    <tr key={c.control_uid}>
                      <td className="font-mono text-cyan-glow">{c.control_uid}</td>
                      <td className="font-mono text-ice">{c.control_type}</td>
                      <td className="font-mono text-amber-glow">{c.target_ref}</td>
                      <td className="font-mono text-muted">{c.node_code ?? "—"}</td>
                      <td><Badge value={c.status} /></td>
                      <td className="font-mono text-[10px] text-muted">{c.execution_uid}</td>
                      <td className="font-mono text-[10px] text-muted">{formatTime(c.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {tab === "catalogue" && (
        <Panel title="Simulated SOAR Action Catalogue" subtitle="All defensive actions validate targets, require permissions, and operate strictly inside the sandbox">
          {!catalogue ? (
            <LoadingState />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {Object.entries(catalogue.actions).map(([name, spec]) => (
                <div key={name} className="rounded-lg border border-border bg-void/50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-cyan-glow">{name}</span>
                    <Badge value={spec.risk_level} />
                  </div>
                  <p className="mt-2 text-xs text-muted">{spec.description}</p>
                  {spec.consequences && <p className="mt-1.5 text-[11px] text-amber-glow/85">{spec.consequences}</p>}
                  <p className="mt-2 font-mono text-[10px] text-emerald-glow">
                    APPROVAL_REQUIRED={String(spec.requires_approval ?? true)} · SIMULATED_ONLY={String(spec.simulated_only)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {tab === "audit" && (
        <Panel title="SOAR Audit Trail" subtitle="Append-only record of validations, approvals, executions, failures, and rollbacks" bodyClassName="p-0">
          {auditLoading && !auditEvents ? (
            <LoadingState />
          ) : !auditEvents || auditEvents.items.length === 0 ? (
            <EmptyState message="No audit events recorded." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-4 py-2.5">Time</th>
                      <th className="px-4 py-2.5">Actor</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Object</th>
                      <th className="px-4 py-2.5">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {auditEvents.items.map((ev) => (
                      <tr key={ev.event_uid} className="hover:bg-elevated/30">
                        <td className="px-4 py-2.5 text-muted">{formatTime(ev.created_at)}</td>
                        <td className="px-4 py-2.5 font-mono text-ice">{ev.actor}</td>
                        <td className="px-4 py-2.5 font-mono text-cyan-glow">{ev.action}</td>
                        <td className="px-4 py-2.5 font-mono text-muted">
                          {ev.object_type}:{ev.object_id}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge value={ev.outcome === "rejected" || ev.outcome === "failed" ? "FAILED" : "active"} label={ev.outcome} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={auditEvents.pagination.page}
                pages={auditEvents.pagination.pages}
                total={auditEvents.pagination.total}
                onPageChange={setAuditPage}
              />
            </>
          )}
        </Panel>
      )}

      {/* Confirmation Dialog required for every action request, approval, rejection, playbook trigger, or rollback */}
      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction?.kind === "queue_action"
            ? `CONFIRM SIMULATED ACTION REQUEST (${reqActionType})`
            : confirmAction?.kind === "trigger_playbook"
              ? `CONFIRM PLAYBOOK EXECUTION (${confirmAction.playbook?.playbook_uid})`
              : confirmAction?.kind === "rollback_run"
                ? `CONFIRM BATCH ROLLBACK (${confirmAction.run?.run_uid})`
                : confirmAction?.exe
                  ? `${confirmAction.kind.toUpperCase()} Simulated Response (${confirmAction.exe.execution_uid})`
                  : ""
        }
        description={
          confirmAction?.kind === "queue_action"
            ? `Queue simulated '${reqActionType}' against target '${reqTargetRef}' on incident #${reqIncidentId}. High-impact controls require analyst approval before executing in the sandbox.`
            : confirmAction?.kind === "trigger_playbook"
              ? `Trigger SOAR playbook '${confirmAction.playbook?.name}' against incident #${triggerIncidentId}? High-impact steps will queue for human approval.`
              : confirmAction?.kind === "rollback_run"
                ? `Roll back all executed actions in playbook run '${confirmAction.run?.run_uid}' inside the sandbox?`
                : confirmAction?.exe
                  ? `Confirm ${confirmAction.kind} for simulated action "${confirmAction.exe.action_type}" on "${confirmAction.exe.target_ref}". This modifies only synthetic Digital Twin state.`
                  : ""
        }
        confirmLabel={
          confirmAction?.kind === "queue_action"
            ? "Confirm Queue Action"
            : confirmAction?.kind === "trigger_playbook"
              ? "Confirm Execute Playbook"
              : confirmAction?.kind === "rollback_run"
                ? "Confirm Rollback Run"
                : confirmAction
                  ? `Confirm ${confirmAction.kind}`
                  : "Confirm"
        }
        tone={confirmAction?.kind === "reject" ? "danger" : confirmAction?.kind === "approve" ? "success" : "primary"}
        busy={busy}
        onConfirm={executeDecision}
        onCancel={() => setConfirmAction(null)}
      />

      {/* Request Simulated Defensive Action Modal (triggers confirmation dialog on submit) */}
      <Modal
        open={requestOpen}
        title="Request Simulated Defensive Action"
        subtitle="Validates target, checks permissions, and routes high-impact actions through human approval"
        onClose={() => setRequestOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setConfirmAction({ kind: "queue_action" });
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="label">Phase 5 Incident</label>
            <select required value={reqIncidentId} onChange={(e) => setReqIncidentId(e.target.value)} className="input text-xs">
              <option value="">Select an incident...</option>
              {(incidents?.items ?? []).map((inc) => (
                <option key={inc.id} value={inc.id}>
                  #{inc.id} {inc.incident_uid} — {inc.title} ({inc.status})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Simulated Defensive Action</label>
            <select value={reqActionType} onChange={(e) => setReqActionType(e.target.value)} className="input text-xs">
              {availableActionKeys.map((k) => (
                <option key={k} value={k}>
                  {catalogue?.actions?.[k]?.label ? `${k} — ${catalogue.actions[k].label}` : k}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Target Reference</label>
            <input
              required
              value={reqTargetRef}
              onChange={(e) => setReqTargetRef(e.target.value)}
              placeholder={catalogue?.actions?.[reqActionType]?.target_hint ?? "Asset code, IP, account, file, connection or session ID"}
              className="input font-mono text-xs"
            />
          </div>
          {reqActionType === "apply_firewall_rule" && (
            <div>
              <label className="label">Simulated Destination Port</label>
              <input type="number" value={reqPort} onChange={(e) => setReqPort(e.target.value)} className="input font-mono text-xs" />
            </div>
          )}
          <div>
            <label className="label">Idempotency Key (optional)</label>
            <input value={reqIdemKey} onChange={(e) => setReqIdemKey(e.target.value)} placeholder="auto-generated if blank" className="input font-mono text-xs" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost" onClick={() => setRequestOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy}>
              Review & Confirm Action
            </button>
          </div>
        </form>
      </Modal>

      {/* Trigger Playbook Target Modal */}
      <Modal
        open={Boolean(triggerPbTarget)}
        title={`Execute Playbook · ${triggerPbTarget?.name ?? ""}`}
        subtitle="Select target incident before confirming automated SOAR playbook run"
        onClose={() => setTriggerPbTarget(null)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (triggerPbTarget) setConfirmAction({ kind: "trigger_playbook", playbook: triggerPbTarget });
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="label">Target Phase 5 Incident</label>
            <select required value={triggerIncidentId} onChange={(e) => setTriggerIncidentId(e.target.value)} className="input text-xs">
              <option value="">Select incident...</option>
              {(incidents?.items ?? []).map((inc) => (
                <option key={inc.id} value={inc.id}>
                  #{inc.id} {inc.incident_uid} — {inc.title} ({inc.status})
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost" onClick={() => setTriggerPbTarget(null)}>Cancel</button>
            <button type="submit" className="btn-primary">Confirm Playbook Trigger</button>
          </div>
        </form>
      </Modal>

      {/* Automated Playbook Builder / Configurator Modal */}
      <PlaybookModal
        open={pbModalOpen}
        mode={pbModalMode}
        playbook={editingPb}
        availableActions={availableActionKeys}
        authHeaders={authHeaders}
        onClose={() => setPbModalOpen(false)}
        onSaved={(detail) => {
          pushToast({ tone: "success", title: "SOAR Playbook Saved", detail });
          refreshAll();
        }}
        onError={(detail) => pushToast({ tone: "error", title: "Playbook Save Failed", detail })}
      />
      <div className="mt-4">
        <PageCinematicStrip
          title="Response & SOAR FX"
          actions={[
            { kind: "shield", label: "Defense Shield" },
            { kind: "experience", id: "biometric", label: "Biometric Command Auth" },
            { kind: "experience", id: "guardian", label: "3D Guardian" },
          ]}
        />
      </div>
    </div>
  );
}
