"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  BrainCircuit,
  CheckCircle2,
  FileCheck2,
  KeyRound,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { analystTokenHeader, apiPost, ApiError } from "@/services/api";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Panel,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { IntelligenceAssessment, Paginated, ResponseAction, SecurityIncident } from "@/types/sentinel";

interface ResponseOutcome {
  message: string;
  simulated: boolean;
  incident_status?: string;
}

export function IntelligenceConsole() {
  const searchParams = useSearchParams();
  const paramIncident = Number(searchParams.get("incident"));
  const { refreshToken, refresh } = useSentinel();
  const urlIncidentId = Number.isFinite(paramIncident) && paramIncident > 0 ? paramIncident : null;
  const [manualSelection, setManualSelection] = useState<{
    forUrlIncidentId: number | null;
    incidentId: number | null;
  }>({ forUrlIncidentId: urlIncidentId, incidentId: null });
  const setIncidentId = (id: number | null) => {
    setManualSelection({ forUrlIncidentId: urlIncidentId, incidentId: id });
  };
  const [token, setToken] = useState(process.env.NEXT_PUBLIC_ANALYST_TOKEN || "");
  const [actor, setActor] = useState("soc-analyst");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);

  const { data: incidentList } = useApi<Paginated<SecurityIncident>>("incidents?page_size=50", undefined, refreshToken);

  const activeManualId =
    manualSelection.forUrlIncidentId === urlIncidentId ? manualSelection.incidentId : null;
  const defaultIncidentId = incidentList?.items.length
    ? (incidentList.items.find((i) => i.status === "open" || i.status === "investigating")?.id ??
      incidentList.items[0].id)
    : null;
  const incidentId = activeManualId ?? urlIncidentId ?? defaultIncidentId;

  const {
    data: assessment,
    loading,
    error,
    refetch,
  } = useApi<IntelligenceAssessment>(
    incidentId ? `intelligence/assessment/${incidentId}` : null,
    undefined,
    refreshToken,
  );
  const { data: actions } = useApi<Paginated<ResponseAction>>(
    incidentId ? `response/actions?incident_id=${incidentId}` : null,
    undefined,
    refreshToken,
  );

  async function runAction(kind: "approve" | "reject" | "recover") {
    if (!incidentId) return;
    setBusy(kind);
    setOutcome(null);
    try {
      const body: Record<string, unknown> = {
        incident_id: incidentId,
        approval_token: token,
        actor: actor || "soc-analyst",
      };
      if (kind === "approve" || kind === "recover") body.note = note || undefined;
      if (kind === "reject") body.reason = note || "Containment not approved after analyst review";
      const result = await apiPost<ResponseOutcome>(
        `response/${kind}`,
        body,
        analystTokenHeader(token),
      );
      setOutcome({ ok: true, text: result.message });
      setNote("");
      refresh();
      refetch();
    } catch (err) {
      setOutcome({ ok: false, text: err instanceof ApiError ? err.detail : "Response action failed" });
    } finally {
      setBusy(null);
    }
  }

  const incident = assessment?.incident;
  const canApprove = incident?.status === "open" || incident?.status === "investigating";
  const canRecover = incident?.status === "contained";

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 06 / AI DECISION INTELLIGENCE"
        title="AI Intelligence & Approved Response"
        description="Deterministic risk reasoning, evidence synthesis, and token-gated simulated containment/recovery. Every response action is recorded in the audit trail; no real infrastructure is touched."
        action={
          <Link href="/incidents" className="btn-ghost">
            Incident Queue
          </Link>
        }
      />

      <div className="mb-5 flex flex-wrap items-end gap-3 panel p-4">
        <div className="min-w-[240px] flex-1">
          <label className="label" htmlFor="incidentSelect">Select Incident</label>
          <select
            id="incidentSelect"
            className="input font-mono text-xs"
            value={incidentId ?? ""}
            onChange={(e) => {
              setIncidentId(Number(e.target.value));
              setOutcome(null);
            }}
          >
            {(incidentList?.items ?? []).map((i) => (
              <option key={i.id} value={i.id}>
                #{i.id} · {i.incident_uid} · {i.node_code} · {i.status}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-[180px]">
          <label className="label" htmlFor="tokenInput">Analyst Approval Token</label>
          <div className="relative">
            <KeyRound className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
            <input
              id="tokenInput"
              type="password"
              className="input pl-8 font-mono text-xs"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Required for response actions"
            />
          </div>
        </div>
      </div>

      {!incidentId ? (
        <EmptyState message="No incidents available for assessment. Generate telemetry or start a simulation first." />
      ) : loading && !assessment ? (
        <LoadingState label="Synthesizing AI risk assessment..." />
      ) : error ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : assessment ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <div className="space-y-5 xl:col-span-2">
            <Panel
              title="Assessment Summary"
              subtitle={`${assessment.explanation_source === "llm" ? "LLM-assisted" : "Deterministic"} analysis · confidence ${formatNumber(assessment.confidence, 3)}`}
              action={<Badge value={assessment.severity} />}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge value={assessment.incident.status} />
                <span className="chip border-border bg-elevated/50 text-muted">{assessment.incident.node_code}</span>
                <span className="chip border-border bg-elevated/50 text-muted">
                  {assessment.threat_classification.replaceAll("_", " ")}
                </span>
              </div>
              <p className="mt-4 text-sm leading-relaxed text-ice/90">{assessment.summary}</p>
              <div className="mt-4 rounded-lg border border-amber-glow/25 bg-amber-glow/5 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-glow">
                  Potential Business Impact
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ice/80">{assessment.potential_business_impact}</p>
              </div>
              <p className="mt-3 text-[10px] leading-relaxed text-muted">{assessment.confidence_definition}</p>
              <p className="mt-2 rounded border border-cyan-glow/20 bg-cyan-glow/5 px-3 py-2 text-[10px] text-cyan-glow/90">
                {assessment.simulation_notice}
              </p>
            </Panel>

            <Panel title="Evidence & Risk Factors" subtitle="Correlated signals used in risk scoring">
              {assessment.evidence.length === 0 ? (
                <EmptyState message="No evidence entries available." />
              ) : (
                <div className="space-y-2">
                  {assessment.evidence.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-start justify-between gap-3 rounded-lg border border-border/60 bg-void/40 p-3 text-xs"
                    >
                      <div>
                        <p className="font-medium capitalize text-ice">
                          {String(item.source ?? item.label ?? item.factor ?? item.name ?? `Signal ${idx + 1}`).replaceAll("_", " ")}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {String(item.fact ?? item.detail ?? item.description ?? "")}
                        </p>
                      </div>
                      {item.contribution !== undefined && (
                        <span className="font-mono text-[11px] text-amber-glow">+{formatNumber(Number(item.contribution), 2)}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="AI Recommendations" subtitle="Prioritized defensive actions for analyst approval">
              <div className="space-y-3">
                {assessment.recommendations.map((rec) => (
                  <div key={rec.id} className="rounded-lg border border-border/60 bg-void/40 p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <BrainCircuit className="mt-0.5 h-4 w-4 shrink-0 text-cyan-glow" />
                        <div>
                          <p className="text-xs font-semibold text-ice">{rec.title}</p>
                          <p className="mt-1 font-mono text-[10px] text-muted">
                            priority {rec.priority} · {rec.action_type} · confidence {formatNumber(rec.confidence, 3)}
                          </p>
                        </div>
                      </div>
                      <Badge value={rec.approval_status} />
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-ice/80">{rec.rationale}</p>
                    <p className="mt-1.5 text-[11px] text-muted">Expected impact: {rec.expected_impact}</p>
                  </div>
                ))}
                {assessment.recovery_recommendations.length > 0 && (
                  <div className="rounded-lg border border-emerald-glow/25 bg-emerald-glow/5 p-3.5">
                    <p className="label text-emerald-glow">Recovery Guidance</p>
                    <ul className="list-disc space-y-1 pl-4 text-[11px] text-ice/80">
                      {assessment.recovery_recommendations.map((line, idx) => (
                        <li key={idx}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </Panel>
          </div>

          <div className="space-y-5">
            <Panel title="Risk Score" subtitle="Composite 0-100 assessment">
              <div className="flex flex-col items-center py-2">
                <div className="relative flex h-36 w-36 items-center justify-center rounded-full border-2 border-amber-glow/40 bg-amber-glow/5">
                  <div className="text-center">
                    <p className="font-mono text-4xl font-semibold text-amber-glow">{formatNumber(assessment.risk_score, 0)}</p>
                    <p className="text-[10px] uppercase tracking-widest text-muted">Risk / 100</p>
                  </div>
                </div>
                <p className="mt-3 text-xs text-muted">{assessment.assessment.risk_category}</p>
                <p className="mt-2 text-center text-[11px] leading-relaxed text-ice/80">
                  {assessment.assessment.explanation}
                </p>
              </div>
            </Panel>

            <Panel title="Approved Response Controls" subtitle="Token-gated simulation actions">
              <div className="space-y-3">
                <div>
                  <label className="label" htmlFor="actorInput">Actor</label>
                  <input
                    id="actorInput"
                    className="input text-xs"
                    value={actor}
                    onChange={(e) => setActor(e.target.value)}
                    maxLength={64}
                  />
                </div>
                <div>
                  <label className="label" htmlFor="noteInput">Approval Note / Rejection Reason</label>
                  <textarea
                    id="noteInput"
                    className="input text-xs"
                    rows={2}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Optional note recorded in audit log"
                    maxLength={500}
                  />
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    className="btn-success w-full"
                    disabled={!canApprove || busy !== null || !token}
                    onClick={() => runAction("approve")}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> {busy === "approve" ? "Approving..." : "Approve Simulated Containment"}
                  </button>
                  <button
                    type="button"
                    className="btn-danger w-full"
                    disabled={!canApprove || busy !== null || !token}
                    onClick={() => runAction("reject")}
                  >
                    <XCircle className="h-3.5 w-3.5" /> {busy === "reject" ? "Rejecting..." : "Reject Containment"}
                  </button>
                  <button
                    type="button"
                    className="btn-primary w-full"
                    disabled={!canRecover || busy !== null || !token}
                    onClick={() => runAction("recover")}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> {busy === "recover" ? "Recovering..." : "Execute Simulated Recovery"}
                  </button>
                </div>

                {!token && (
                  <p className="text-[11px] text-amber-glow">Enter the analyst approval token above to enable response actions.</p>
                )}
                {!canApprove && !canRecover && (
                  <p className="flex items-center gap-1.5 text-[11px] text-muted">
                    <ShieldAlert className="h-3.5 w-3.5" /> Incident is {incident?.status}; no pending containment decision.
                  </p>
                )}
                {outcome && (
                  <p
                    className={`rounded-lg border p-2.5 text-[11px] ${
                      outcome.ok
                        ? "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow"
                        : "border-rose-glow/35 bg-rose-glow/10 text-rose-glow"
                    }`}
                  >
                    {outcome.text}
                  </p>
                )}
              </div>
            </Panel>

            <Panel title="Response Audit Trail" subtitle="Executed simulated actions">
              {!actions || actions.items.length === 0 ? (
                <EmptyState message="No response actions recorded for this incident." />
              ) : (
                <div className="space-y-2">
                  {actions.items.map((a) => (
                    <div key={a.id} className="rounded-lg border border-border/60 bg-void/40 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-cyan-glow">{a.action_type}</span>
                        <Badge value={a.status} />
                      </div>
                      <p className="mt-1 text-[10px] text-muted">
                        {a.actor} · {formatTime(a.executed_at ?? a.requested_at)}
                      </p>
                      {a.approval_note && <p className="mt-1 text-[11px] text-ice/80">{a.approval_note}</p>}
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Assessment Metadata" bodyClassName="p-4">
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <FileCheck2 className="h-3.5 w-3.5 text-cyan-glow" />
                <span>Assessment #{assessment.assessment.id} · {formatTime(assessment.assessment.assessed_at)}</span>
              </div>
            </Panel>
          </div>
        </div>
      ) : null}
    </div>
  );
}
