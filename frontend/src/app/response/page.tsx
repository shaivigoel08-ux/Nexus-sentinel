"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Plus, RefreshCw, RotateCcw, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { analystTokenHeader, apiPost, ApiError } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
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
} from "@/types/sentinel";

export default function DefensiveResponsePage() {
  const { analystToken, setAuthModalOpen, refreshToken, refresh, pushToast } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);

  const [tab, setTab] = useState("executions");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);

  const [confirmAction, setConfirmAction] = useState<{
    kind: "approve" | "reject" | "rollback";
    exe: Phase5ResponseExecution;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const [requestOpen, setRequestOpen] = useState(false);
  const [reqIncidentId, setReqIncidentId] = useState("");
  const [reqActionType, setReqActionType] = useState("isolate_node");
  const [reqTargetRef, setReqTargetRef] = useState("");
  const [reqIdemKey, setReqIdemKey] = useState("");

  const {
    data: executions,
    loading: execLoading,
    error: execError,
    errorStatus: execStatus,
    refetch: refetchExec,
  } = useApi<Paginated<Phase5ResponseExecution>>(
    analystToken ? "threat-intel/response/executions" : null,
    { status: statusFilter || undefined, page, page_size: 25 },
    refreshToken,
    authHeaders,
  );

  const { data: catalogue } = useApi<{ actions: Record<string, { risk_level: string; description: string; simulated_only: boolean }>; simulated_only: boolean }>(
    analystToken ? "threat-intel/response/catalogue" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const { data: effectiveness } = useApi<Phase5EffectivenessMetrics>(
    analystToken ? "threat-intel/effectiveness" : null,
    undefined,
    refreshToken,
    authHeaders,
  );

  const { data: incidents } = useApi<Paginated<Phase5IncidentSummary>>(
    analystToken ? "threat-intel/incidents" : null,
    { page_size: 50 },
    refreshToken,
    authHeaders,
  );

  const { data: auditEvents, loading: auditLoading } = useApi<Paginated<Phase5AuditEvent>>(
    analystToken ? "threat-intel/audit" : null,
    { page: auditPage, page_size: 25 },
    refreshToken,
    authHeaders,
  );

  async function executeDecision() {
    if (!confirmAction) return;
    setBusy(true);
    try {
      const { kind, exe } = confirmAction;
      const res = await apiPost<{ execution_uid: string; status: string; outcome_message?: string }>(
        `threat-intel/response/${exe.execution_uid}/${kind}`,
        { reason: `Analyst ${kind} via Defensive Response Centre` },
        authHeaders,
      );
      pushToast({
        tone: kind === "reject" ? "warning" : "success",
        title: `Simulated action ${res.status}`,
        detail: `${res.execution_uid} (simulated only)`,
      });
      setConfirmAction(null);
      refresh();
      refetchExec();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Response transition failed",
        detail: err instanceof ApiError ? err.detail : "Unexpected error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestAction(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiPost<{ created: boolean; execution_uid: string; status: string }>(
        "threat-intel/response/request",
        {
          incident_id: Number(reqIncidentId),
          action_type: reqActionType,
          target_ref: reqTargetRef.trim(),
          idempotency_key: reqIdemKey.trim() || `ui-${Date.now()}`,
        },
        authHeaders,
      );
      pushToast({
        tone: "success",
        title: res.created ? "Simulated response queued" : "Existing idempotent request returned",
        detail: `${res.execution_uid} (${res.status})`,
      });
      setRequestOpen(false);
      setReqTargetRef("");
      setReqIdemKey("");
      refresh();
      refetchExec();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Failed to queue response",
        detail: err instanceof ApiError ? err.detail : "Unexpected error",
      });
    } finally {
      setBusy(false);
    }
  }

  if (!analystToken || execStatus === 401 || execStatus === 403 || execStatus === 503) {
    return (
      <div>
        <PageHeader
          eyebrow="SECTOR 06 / DEFENSIVE RESPONSE CENTRE"
          title="Simulated Defensive Response"
          description="Analyst-gated simulated containment, rejection, rollback, and audit trail."
        />
        <UnauthorizedState
          message={execError ?? "Defensive response endpoints require a valid X-Analyst-Token."}
          onAuthenticate={() => setAuthModalOpen(true)}
        />
      </div>
    );
  }

  const byStatus = effectiveness?.executions_by_status ?? {};

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SECTOR 06 / DEFENSIVE RESPONSE CENTRE"
        title="Simulated Defensive Response"
        description="Review, approve, reject, or roll back simulated defensive actions. All operations affect only synthetic Digital Twin state."
        action={
          <>
            <button type="button" className="btn-ghost" onClick={refresh}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
            <button type="button" className="btn-primary" onClick={() => setRequestOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Request Simulated Action
            </button>
          </>
        }
      />

      <div className="rounded-lg border border-amber-glow/35 bg-amber-glow/10 px-4 py-3 text-xs text-amber-glow">
        <ShieldAlert className="mr-2 inline h-4 w-4" />
        <strong>SIMULATED ONLY:</strong> No real firewalls, endpoints, cloud resources, or identity accounts are modified by any action in this console.
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Pending Approvals" value={byStatus.PENDING_APPROVAL ?? 0} hint="Awaiting analyst decision" tone="amber" icon={<ShieldAlert className="h-4 w-4" />} />
        <KpiCard label="Simulated Executed" value={byStatus.SIMULATED_EXECUTED ?? 0} hint="Synthetic state updated" tone="emerald" icon={<ShieldCheck className="h-4 w-4" />} />
        <KpiCard label="Rolled Back" value={byStatus.ROLLED_BACK ?? 0} hint={`${byStatus.REJECTED ?? 0} rejected · ${byStatus.FAILED ?? 0} failed`} tone="cyan" icon={<RotateCcw className="h-4 w-4" />} />
        <KpiCard label="Audit Events" value={effectiveness?.audit_event_count ?? 0} hint="ORM append-only log" tone="violet" icon={<CheckCircle2 className="h-4 w-4" />} />
      </div>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "executions", label: "Response Executions", count: executions?.pagination.total },
          { id: "catalogue", label: "Simulated Catalogue", count: catalogue ? Object.keys(catalogue.actions).length : undefined },
          { id: "audit", label: "Audit Trail", count: auditEvents?.pagination.total },
        ]}
      />

      {tab === "executions" && (
        <Panel
          title="Response Execution Queue"
          bodyClassName="p-0"
          action={
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="input w-48 py-1.5 text-xs"
            >
              <option value="">All statuses</option>
              <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
              <option value="SIMULATED_EXECUTED">SIMULATED_EXECUTED</option>
              <option value="REJECTED">REJECTED</option>
              <option value="FAILED">FAILED</option>
              <option value="ROLLED_BACK">ROLLED_BACK</option>
            </select>
          }
        >
          {execLoading && !executions ? (
            <LoadingState />
          ) : execError ? (
            <ErrorState message={execError} onRetry={refetchExec} />
          ) : !executions || executions.items.length === 0 ? (
            <EmptyState message="No response executions match the current filter." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-4 py-2.5">Execution UID</th>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Target</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Requested</th>
                      <th className="px-4 py-2.5">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {executions.items.map((exe) => (
                      <tr key={exe.execution_uid} className="hover:bg-elevated/30">
                        <td className="px-4 py-2.5 font-mono text-cyan-glow">{exe.execution_uid}</td>
                        <td className="px-4 py-2.5 font-mono text-ice">{exe.action_type}</td>
                        <td className="px-4 py-2.5 font-mono text-muted">{exe.target_ref}</td>
                        <td className="px-4 py-2.5">
                          <Badge value={exe.status} />
                        </td>
                        <td className="px-4 py-2.5 text-muted">{formatTime(exe.requested_at)}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            {exe.status === "PENDING_APPROVAL" && (
                              <>
                                <button
                                  type="button"
                                  className="btn-success px-2.5 py-1 text-[11px]"
                                  onClick={() => setConfirmAction({ kind: "approve", exe })}
                                >
                                  <CheckCircle2 className="h-3 w-3" /> Approve
                                </button>
                                <button
                                  type="button"
                                  className="btn-danger px-2.5 py-1 text-[11px]"
                                  onClick={() => setConfirmAction({ kind: "reject", exe })}
                                >
                                  <XCircle className="h-3 w-3" /> Reject
                                </button>
                              </>
                            )}
                            {exe.status === "SIMULATED_EXECUTED" && (
                              <button
                                type="button"
                                className="btn-ghost px-2.5 py-1 text-[11px]"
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
      )}

      {tab === "catalogue" && (
        <Panel title="Simulated Action Catalogue" subtitle="All 6 actions operate exclusively on synthetic Digital Twin state">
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
                  <p className="mt-2 font-mono text-[10px] text-emerald-glow">SIMULATED_ONLY={String(spec.simulated_only)}</p>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {tab === "audit" && (
        <Panel title="Phase 5 Audit Trail" subtitle="Application-level append-only event log" bodyClassName="p-0">
          {auditLoading && !auditEvents ? (
            <LoadingState />
          ) : !auditEvents || auditEvents.items.length === 0 ? (
            <EmptyState message="No Phase 5 audit events recorded." />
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

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction
            ? `${confirmAction.kind.toUpperCase()} Simulated Response (${confirmAction.exe.execution_uid})`
            : ""
        }
        description={
          confirmAction
            ? `Confirm ${confirmAction.kind} for simulated action "${confirmAction.exe.action_type}" on "${confirmAction.exe.target_ref}". This modifies only synthetic Digital Twin state.`
            : ""
        }
        confirmLabel={confirmAction ? `Confirm ${confirmAction.kind}` : "Confirm"}
        tone={confirmAction?.kind === "reject" ? "danger" : confirmAction?.kind === "approve" ? "success" : "primary"}
        busy={busy}
        onConfirm={executeDecision}
        onCancel={() => setConfirmAction(null)}
      />

      <Modal open={requestOpen} title="Request Simulated Defensive Action" subtitle="Queued as PENDING_APPROVAL until an analyst approves" onClose={() => setRequestOpen(false)}>
        <form onSubmit={handleRequestAction} className="space-y-3">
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
            <label className="label">Action Type (Simulated)</label>
            <select value={reqActionType} onChange={(e) => setReqActionType(e.target.value)} className="input text-xs">
              <option value="isolate_node">isolate_node</option>
              <option value="quarantine_asset">quarantine_asset</option>
              <option value="block_ioc">block_ioc</option>
              <option value="denylist_ioc">denylist_ioc</option>
              <option value="increase_monitoring">increase_monitoring</option>
              <option value="disable_account">disable_account</option>
            </select>
          </div>
          <div>
            <label className="label">Target Reference (Node Code or IOC)</label>
            <input required value={reqTargetRef} onChange={(e) => setReqTargetRef(e.target.value)} placeholder="e.g. NS-EPT-001 or 198.51.100.250" className="input font-mono text-xs" />
          </div>
          <div>
            <label className="label">Idempotency Key (optional)</label>
            <input value={reqIdemKey} onChange={(e) => setReqIdemKey(e.target.value)} placeholder="auto-generated if blank" className="input font-mono text-xs" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost" onClick={() => setRequestOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Queueing..." : "Queue Simulated Action"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
