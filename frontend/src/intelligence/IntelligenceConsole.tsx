"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Clock,
  FileCheck2,
  GitBranch,
  KeyRound,
  MessageSquare,
  Network,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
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
  Tabs,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type {
  IntelligenceAssessment,
  Paginated,
  ResponseAction,
  SecurityIncident,
  UnifiedInvestigation,
} from "@/types/sentinel";

interface ResponseOutcome {
  message: string;
  simulated: boolean;
  incident_status?: string;
}

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  source?: string;
  confidence?: number;
  timestamp: string;
}

const PRESET_QUESTIONS = [
  "Why was this endpoint flagged?",
  "Show me the attack chain.",
  "What is the business impact?",
  "Which assets are at risk?",
  "What should I do next?",
];

export function IntelligenceConsole() {
  const searchParams = useSearchParams();
  const paramIncident = Number(searchParams.get("incident"));
  const { refreshToken, refresh, analystToken, authRequired, analystActor } = useSentinel();
  const urlIncidentId = Number.isFinite(paramIncident) && paramIncident > 0 ? paramIncident : null;
  const [manualSelection, setManualSelection] = useState<{
    forUrlIncidentId: number | null;
    incidentId: number | null;
  } | null>(null);
  const setIncidentId = (id: number | null) => {
    setManualSelection({ forUrlIncidentId: urlIncidentId, incidentId: id });
  };
  const [token, setToken] = useState(analystToken || process.env.NEXT_PUBLIC_ANALYST_TOKEN || "");
  const [actor, setActor] = useState(analystActor || "soc-analyst");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);
  const [evidenceTab, setEvidenceTab] = useState("signals");
  const [qaQuestion, setQaQuestion] = useState("Why was this endpoint flagged?");
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  const [qaBusy, setQaBusy] = useState(false);

  useEffect(() => {
    if (analystToken && !token) setToken(analystToken);
  }, [analystToken, token]);

  const { data: incidentList } = useApi<Paginated<SecurityIncident>>("incidents?page_size=50", undefined, refreshToken);

  const activeManualId =
    manualSelection?.forUrlIncidentId === urlIncidentId ? manualSelection.incidentId : undefined;
  const defaultIncidentId = incidentList?.items.length
    ? (incidentList.items.find((i) => i.status === "open" || i.status === "investigating")?.id ??
      incidentList.items[0].id)
    : null;
  const incidentId = activeManualId !== undefined ? activeManualId : urlIncidentId ?? defaultIncidentId;

  useEffect(() => {
    setChatHistory([]);
  }, [incidentId]);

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
  const { data: investigation, refetch: refetchInvestigation } = useApi<UnifiedInvestigation>(
    incidentId ? `intelligence/investigation/${incidentId}` : null,
    undefined,
    refreshToken,
  );
  const { data: actions } = useApi<Paginated<ResponseAction>>(
    incidentId ? `response/actions?incident_id=${incidentId}` : null,
    undefined,
    refreshToken,
  );

  async function submitQuestion(text: string) {
    const clean = text.trim();
    if (!incidentId || !clean) return;
    setQaBusy(true);
    const now = new Date().toISOString();
    setChatHistory((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", text: clean, timestamp: now },
    ]);
    try {
      const res = await apiPost<{ answer: string; explanation_source?: string; confidence?: number }>(
        "intelligence/investigate",
        { incident_id: incidentId, question: clean },
      );
      setChatHistory((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: res.answer,
          source: res.explanation_source ?? "deterministic",
          confidence: res.confidence,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setChatHistory((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          text: err instanceof ApiError ? err.detail : "Investigator query failed",
          source: "error",
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setQaBusy(false);
    }
  }

  async function askInvestigator(e: React.FormEvent) {
    e.preventDefault();
    await submitQuestion(qaQuestion);
  }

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
      refetchInvestigation();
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
    <div className="space-y-5">
      <PageHeader
        eyebrow="SECTOR 11 / NEXUS AI INTELLIGENCE WORKSPACE"
        title="AI Intelligence & Approved Response"
        description="Autonomous cybersecurity investigation assistant combining ML deviations, IOC correlations, attack chain reconstruction, MITRE ATT&CK mapping, and defensive consequence analysis backed strictly by recorded simulation events."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/network" className="btn-ghost">
              <Network className="h-3.5 w-3.5 text-cyan-glow" /> 3D Digital Twin
            </Link>
            <Link href="/incidents" className="btn-ghost">
              Incident Queue
            </Link>
          </div>
        }
      />

      <div className="panel flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-[260px] flex-1">
          <label className="label" htmlFor="incidentSelect">Select Incident Under Investigation</label>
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
                #{i.id} · {i.incident_uid} · {i.node_code} · {i.severity} · {i.status}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-[200px]">
          <label className="label" htmlFor="tokenInput">Analyst Approval Token</label>
          <div className="relative">
            <KeyRound className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
            <input
              id="tokenInput"
              type="password"
              className="input pl-8 font-mono text-xs"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={authRequired ? "Required for response actions" : "Optional in local open sandbox"}
            />
          </div>
        </div>
      </div>

      {!incidentId ? (
        <EmptyState message="No incidents available for assessment. Generate telemetry or start a simulation first." />
      ) : loading && !assessment ? (
        <LoadingState label="Synthesizing NEXUS AI Intelligence workspace..." />
      ) : error ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : assessment ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <div className="space-y-5 xl:col-span-2">
            {/* AI Reasoning Summary & Severity/Confidence Header */}
            <Panel
              title="AI Reasoning Summary"
              subtitle={`${assessment.explanation_source === "llm" ? "LLM + Deterministic Grounding" : "Deterministic Rules Fallback Active"} · priority ${investigation?.priority ?? "P2"} · confidence ${formatNumber(assessment.confidence, 3)}`}
              action={<Badge value={assessment.severity} />}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge value={assessment.incident.status} />
                <span className="chip border-cyan-glow/35 bg-cyan-glow/10 text-cyan-glow">{assessment.incident.node_code}</span>
                <span className="chip border-border bg-elevated/50 text-muted">
                  {assessment.threat_classification.replaceAll("_", " ")}
                </span>
                <span className="chip border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow">
                  CONF {Math.round(assessment.confidence * 100)}%
                </span>
              </div>
              <p className="mt-4 text-sm leading-relaxed text-ice/90">{investigation?.summary ?? assessment.summary}</p>
              <div className="mt-4 rounded-lg border border-amber-glow/25 bg-amber-glow/5 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-glow">
                  Potential Business Impact
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ice/80">{assessment.potential_business_impact}</p>
              </div>
              {investigation?.missing_evidence && investigation.missing_evidence.length > 0 && (
                <div className="mt-3 rounded-lg border border-rose-glow/25 bg-rose-glow/5 p-3">
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-glow">
                    <AlertTriangle className="h-3 w-3" /> Observed Evidence Gaps (Never Fabricated)
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-ice/80">
                    {investigation.missing_evidence.map((gap, i) => (
                      <li key={i}>{gap}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="mt-3 text-[10px] leading-relaxed text-muted">{assessment.confidence_definition}</p>
              <p className="mt-2 rounded border border-cyan-glow/20 bg-cyan-glow/5 px-3 py-2 text-[10px] text-cyan-glow/90">
                {assessment.simulation_notice}
              </p>
            </Panel>

            {/* Conversational Analyst Panel */}
            <Panel
              title="Conversational Security Analyst"
              subtitle="Ask targeted investigation questions grounded exclusively in stored telemetry, correlations, and topology reachability"
              action={
                <span className="chip border-cyan-glow/30 bg-cyan-glow/10 text-cyan-glow">
                  <Sparkles className="h-3 w-3" /> {assessment.explanation_source === "llm" ? "AI + Rules" : "Rules-Based AI"}
                </span>
              }
            >
              <div className="mb-3 flex flex-wrap gap-1.5">
                {PRESET_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={qaBusy}
                    onClick={() => {
                      setQaQuestion(q);
                      void submitQuestion(q);
                    }}
                    className="rounded-md border border-border/80 bg-elevated/40 px-2.5 py-1 text-[11px] text-ice/85 transition hover:border-cyan-glow/45 hover:text-cyan-glow"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <div className="mb-3 max-h-64 space-y-2.5 overflow-y-auto rounded-lg border border-border/70 bg-void/60 p-3">
                {chatHistory.length === 0 ? (
                  <p className="text-xs text-muted">
                    Select a quick prompt above or type a question below to inspect evidence, attack chains, affected assets, business impact, or next recommended controls.
                  </p>
                ) : (
                  chatHistory.map((turn) => (
                    <div
                      key={turn.id}
                      className={`rounded-lg border p-3 text-xs ${
                        turn.role === "user"
                          ? "ml-8 border-cyan-glow/30 bg-cyan-glow/5 text-ice"
                          : "mr-4 border-border/80 bg-surface/80 text-ice/90"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between text-[10px] font-mono text-muted">
                        <span>{turn.role === "user" ? "SOC ANALYST" : `NEXUS AI INTELLIGENCE (${turn.source ?? "deterministic"})`}</span>
                        {turn.confidence !== undefined && <span>CONF {Math.round(turn.confidence * 100)}%</span>}
                      </div>
                      <p className="leading-relaxed">{turn.text}</p>
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={askInvestigator} className="flex gap-2">
                <div className="relative flex-1">
                  <MessageSquare className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-cyan-glow" />
                  <input
                    id="qaInput"
                    className="input pl-8 text-xs"
                    value={qaQuestion}
                    onChange={(e) => setQaQuestion(e.target.value)}
                    placeholder="Ask: Why was this endpoint flagged? Show me the attack chain. What should I do next?"
                  />
                </div>
                <button type="submit" className="btn-primary px-4 text-xs" disabled={qaBusy || !qaQuestion.trim()}>
                  <Send className="h-3.5 w-3.5" /> {qaBusy ? "Analyzing..." : "Ask"}
                </button>
              </form>
            </Panel>

            {/* Attack Chain Reconstruction & MITRE Mapping */}
            {investigation && (
              <Panel
                title="Attack Chain Reconstruction & MITRE ATT&CK"
                subtitle="Chronological stage synthesis reconstructed from recorded events and active topology reachability"
                action={
                  <Link href="/network" className="btn-ghost px-2.5 py-1 text-[11px]">
                    <GitBranch className="h-3.5 w-3.5 text-cyan-glow" /> Trace in 3D Twin
                  </Link>
                }
              >
                <div className="space-y-4">
                  <div>
                    <p className="label">MITRE ATT&CK Techniques ({investigation.mitre_techniques?.length ?? 0})</p>
                    <div className="flex flex-wrap gap-2">
                      {(investigation.mitre_techniques ?? []).map((t) => (
                        <div key={t.technique_id} className="rounded-lg border border-rose-glow/30 bg-rose-glow/5 px-2.5 py-1.5 text-[11px]">
                          <span className="font-mono font-semibold text-rose-glow">{t.technique_id}</span>{" "}
                          <span className="text-ice">{t.name}</span>{" "}
                          <span className="text-muted">({t.tactic})</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {investigation.attack_chain && investigation.attack_chain.length > 0 && (
                    <div className="space-y-2">
                      <p className="label">Reconstructed Attack Progression</p>
                      {investigation.attack_chain.map((st) => (
                        <div key={`${st.step}-${st.source_ref}`} className="flex items-start gap-3 rounded-lg border border-border/70 bg-void/50 p-3 text-xs">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-cyan-glow/40 bg-cyan-glow/10 font-mono text-[11px] font-semibold text-cyan-glow">
                            {st.step}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-ice">{st.stage}</span>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[10px] text-cyan-glow">{st.source_ref}</span>
                                <Badge value={st.status === "contained" ? "approved" : st.status === "inferred_exposure" ? "HIGH" : "running"} label={st.status} />
                              </div>
                            </div>
                            <p className="mt-1 text-[11px] text-muted">{st.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="rounded-lg border border-border/70 bg-void/50 p-3 text-xs">
                    <p className="label">Affected Assets & Critical Blast Radius (Policy violations: {investigation.blast_radius?.policy_violations_on_node ?? 0})</p>
                    {(investigation.blast_radius?.reachable_critical_databases ?? []).length === 0 ? (
                      <p className="text-[11px] text-emerald-glow">No reachable critical database paths detected from this asset.</p>
                    ) : (
                      <ul className="space-y-1.5 font-mono text-[11px] text-amber-glow">
                        {investigation.blast_radius.reachable_critical_databases.map((dbPath) => (
                          <li key={dbPath.target_code}>
                            {dbPath.target_code} ({dbPath.min_hops} hops): {dbPath.sample_path.join(" → ")}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </Panel>
            )}

            {/* Evidence Explorer */}
            <Panel
              title="Evidence Explorer"
              subtitle="Inspect triggering telemetry metrics, ML z-score drivers, suspicious patterns, and peer alerts"
              action={
                <Tabs
                  active={evidenceTab}
                  onChange={setEvidenceTab}
                  tabs={[
                    { id: "signals", label: "Signals & Weights", count: assessment.evidence.length },
                    { id: "patterns", label: "Suspicious Patterns", count: investigation?.suspicious_patterns?.length },
                    { id: "correlated", label: "Peer Alerts & Flows", count: investigation?.related_detections?.length },
                  ]}
                />
              }
            >
              {evidenceTab === "signals" && (
                assessment.evidence.length === 0 ? (
                  <EmptyState message="No evidence entries available." />
                ) : (
                  <div className="space-y-2">
                    {assessment.evidence.map((item, idx) => (
                      <div key={idx} className="flex items-start justify-between gap-3 rounded-lg border border-border/60 bg-void/40 p-3 text-xs">
                        <div>
                          <p className="font-medium capitalize text-ice">
                            {String(item.source ?? item.label ?? item.factor ?? `Signal ${idx + 1}`).replaceAll("_", " ")}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted">{String(item.fact ?? item.detail ?? "")}</p>
                        </div>
                        {item.contribution !== undefined && (
                          <span className="font-mono text-[11px] text-amber-glow">+{formatNumber(Number(item.contribution), 2)}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )
              )}

              {evidenceTab === "patterns" && (
                !investigation?.suspicious_patterns?.length ? (
                  <EmptyState message="No distinct multi-signal pattern clusters observed." />
                ) : (
                  <ul className="space-y-2 text-xs">
                    {investigation.suspicious_patterns.map((p, idx) => (
                      <li key={idx} className="flex items-start gap-2 rounded-lg border border-amber-glow/25 bg-amber-glow/5 p-3 text-ice/90">
                        <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-glow" />
                        <span>{p}</span>
                      </li>
                    ))}
                  </ul>
                )
              )}

              {evidenceTab === "correlated" && (
                !investigation?.related_detections?.length ? (
                  <EmptyState message="No correlated detections recorded on this asset or directly linked peers." />
                ) : (
                  <div className="space-y-2 text-xs">
                    {investigation.related_detections.map((d) => (
                      <div key={d.detection_uid} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-void/40 p-3">
                        <div>
                          <p className="font-mono text-[11px] text-cyan-glow">
                            {d.detection_uid} · {d.node_code}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted">{d.explanation}</p>
                        </div>
                        <Badge value={d.severity} />
                      </div>
                    ))}
                  </div>
                )
              )}
            </Panel>

            {/* Defensive Recommendations & Consequences */}
            <Panel title="Recommended Actions & Consequence Analysis" subtitle="Simulated operational impact and blast-radius effects before approval">
              <div className="space-y-3">
                {(investigation?.action_consequences ?? []).map((act) => (
                  <div key={act.action_type} className="rounded-lg border border-border/70 bg-void/50 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ice">{act.label}</span>
                      <Badge
                        value={act.already_executed ? "approved" : "idle"}
                        label={act.already_executed ? `EXECUTED (${act.execution_count}x)` : "NOT YET EXECUTED"}
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] text-ice/85">{act.consequence_summary}</p>
                    <div className="mt-2 grid grid-cols-1 gap-2 font-mono text-[10px] text-muted sm:grid-cols-2">
                      <span className="rounded border border-border/50 bg-void/60 px-2 py-1">
                        Service Impact: {act.service_impact}
                      </span>
                      <span className="rounded border border-border/50 bg-void/60 px-2 py-1">
                        Blast Radius: {act.blast_radius_effect}
                      </span>
                    </div>
                  </div>
                ))}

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
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          <div className="space-y-5">
            <Panel title="Risk & Confidence" subtitle="Composite 0-100 posture">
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

            <Panel title="Analyst Approval Controls" subtitle="Token-gated simulation actions">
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
                    disabled={!canApprove || busy !== null || (authRequired && !token)}
                    onClick={() => runAction("approve")}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> {busy === "approve" ? "Approving..." : "Approve Simulated Containment"}
                  </button>
                  <button
                    type="button"
                    className="btn-danger w-full"
                    disabled={!canApprove || busy !== null || (authRequired && !token)}
                    onClick={() => runAction("reject")}
                  >
                    <XCircle className="h-3.5 w-3.5" /> {busy === "reject" ? "Rejecting..." : "Reject Containment"}
                  </button>
                  <button
                    type="button"
                    className="btn-primary w-full"
                    disabled={!canRecover || busy !== null || (authRequired && !token)}
                    onClick={() => runAction("recover")}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> {busy === "recover" ? "Recovering..." : "Execute Simulated Recovery"}
                  </button>
                </div>

                {authRequired && !token && (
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

            <Panel title="Investigation Timeline" subtitle="Chronological event, IOC, and triage trail">
              {!investigation?.investigation_timeline?.length ? (
                <EmptyState message="No timeline records logged." />
              ) : (
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {investigation.investigation_timeline.map((t, i) => (
                    <div key={i} className="rounded-lg border border-border/60 bg-void/40 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between font-mono text-[10px]">
                        <span className="text-cyan-glow">{t.event}</span>
                        <span className="flex items-center gap-1 text-muted">
                          <Clock className="h-2.5 w-2.5" /> {formatTime(t.timestamp)}
                        </span>
                      </div>
                      <p className="mt-1 text-ice/85">{t.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Response Audit Trail" subtitle="Executed simulated actions">
              {!actions?.items || actions.items.length === 0 ? (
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
