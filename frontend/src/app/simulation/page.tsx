"use client";

import { useMemo, useState } from "react";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";
import Link from "next/link";
import {
  Activity,
  Award,
  CheckCircle2,
  ClipboardCheck,
  FastForward,
  Gauge,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  Square,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";
import { analystTokenHeader, apiDelete, apiGet, apiPost, ApiError } from "@/services/api";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  Drawer,
  EmptyState,
  KpiCard,
  Modal,
  PageHeader,
  Panel,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type {
  Scenario,
  ScenarioTimelineStage,
  SimulationEvaluationReport,
  SimulationRunRecord,
  SimulationStatus,
} from "@/types/sentinel";
import { useApi } from "@/hooks/useApi";

const SPEEDS = [0.25, 0.5, 1, 2, 4] as const;

export default function SimulationPage() {
  const {
    simulation,
    simulationError,
    refreshSimulation,
    liveEvents,
    refreshToken,
    refresh,
    analystToken,
    authRequired,
    setAuthModalOpen,
    pushToast,
  } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);

  const { data: catalog, refetch: refetchCatalog } = useApi<{ scenarios: Scenario[] }>("simulation/scenarios", undefined, refreshToken);
  const { data: runsData, refetch: refetchRuns } = useApi<{ items: SimulationRunRecord[] }>("simulation/runs", { limit: 15 }, refreshToken);

  const [scenario, setScenario] = useState("network_recon");
  const [difficultyFilter, setDifficultyFilter] = useState<"all" | "beginner" | "intermediate" | "advanced" | "expert">("all");
  const [target, setTarget] = useState("NS-GW-001");
  const [seed, setSeed] = useState(42);
  const [intensity, setIntensity] = useState(1.6);
  const [speedMultiplier, setSpeedMultiplier] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [report, setReport] = useState<SimulationEvaluationReport | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  // Persistent Scenario Editor Modal State
  const [createOpen, setCreateOpen] = useState(false);
  const [customSc, setCustomSc] = useState({
    scenario_key: "",
    name: "",
    description: "",
    difficulty_level: "intermediate" as "beginner" | "intermediate" | "advanced" | "expert",
    expected_category: "Suspicious authentication activity",
    default_target: "NS-SRV-003",
    intensity: 1.8,
    max_events: 24,
    ioc_domain: "",
    ioc_ip: "",
    affected_assets: "NS-SRV-003, NS-DB-001",
    detection_opportunities: "ML Z-score spike > 3.0 on target asset; IOC beacon match",
    response_opportunities: "Approve simulated isolation or elevate monitoring",
    success_criteria: "Detect anomaly and isolate target asset within 3 ticks",
    failure_criteria: "Critical severity events persist unmitigated past tick 4",
  });
  const [customStages, setCustomStages] = useState<ScenarioTimelineStage[]>([
    {
      stage_id: "stage_1_probe",
      tick_offset: 1,
      title: "Initial Suspicious Probe",
      vector: "credential_storm",
      target_code: "NS-SRV-003",
      severity: "HIGH",
      mitre_technique: "T1110 Brute Force",
    },
  ]);

  const scenariosList = useMemo(() => catalog?.scenarios ?? [], [catalog]);
  const selectedScenario = useMemo(
    () => scenariosList.find((s) => s.key === scenario) ?? scenariosList[0] ?? null,
    [scenariosList, scenario],
  );
  const filteredScenarios = useMemo(
    () =>
      difficultyFilter === "all"
        ? scenariosList
        : scenariosList.filter((s) => (s.difficulty_level ?? "intermediate") === difficultyFilter),
    [scenariosList, difficultyFilter],
  );

  async function control(action: "start" | "pause" | "resume" | "stop" | "reset" | "step" | "replay") {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusy(action);
    setFeedback(null);
    try {
      const body =
        action === "start"
          ? { scenario, target_node_code: target || null, seed, intensity, speed_multiplier: speedMultiplier }
          : action === "reset"
            ? { seed }
            : action === "replay"
              ? { seed }
              : {};
      const result = await apiPost<SimulationStatus & { evaluation_report?: SimulationEvaluationReport }>(
        `simulation/${action}`,
        body,
        authHeaders,
      );
      setFeedback({ ok: true, text: `Simulation ${action} succeeded (${result.status}, tick ${result.tick_count ?? 0}).` });
      if (action === "stop" && result.evaluation_report) {
        setReport(result.evaluation_report);
        setReportOpen(true);
      }
      await refreshSimulation();
      refresh();
      refetchRuns();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof ApiError ? err.detail : "Simulation control failed" });
    } finally {
      setBusy(null);
    }
  }

  async function changeSpeed(nextSpeed: number) {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setSpeedMultiplier(nextSpeed);
    try {
      await apiPost<SimulationStatus>("simulation/speed", { speed_multiplier: nextSpeed }, authHeaders);
      await refreshSimulation();
    } catch {
      // speed will apply cleanly on next start
    }
  }

  async function openEvaluationReport(runId?: number) {
    setBusy("report");
    try {
      const path = runId ? `simulation/runs/${runId}/report` : "simulation/report";
      const data = await apiGet<SimulationEvaluationReport>(path);
      setReport(data);
      setReportOpen(true);
    } catch (err) {
      pushToast({ tone: "error", title: "Failed to load evaluation report", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(null);
    }
  }

  async function replayHistoricalRun(runId: number, runSeed: number) {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusy(`replay-${runId}`);
    try {
      await apiPost<SimulationStatus>("simulation/replay", { session_id: runId, seed: runSeed }, authHeaders);
      pushToast({ tone: "success", title: "Deterministic replay started", detail: `Replaying run #${runId} (seed=${runSeed})` });
      await refreshSimulation();
      refresh();
      refetchRuns();
    } catch (err) {
      pushToast({ tone: "error", title: "Replay failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateScenario(e: React.FormEvent) {
    e.preventDefault();
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusy("create_scenario");
    try {
      const ioc_observables_json: Record<string, string> = {};
      if (customSc.ioc_domain.trim()) ioc_observables_json.domain = customSc.ioc_domain.trim();
      if (customSc.ioc_ip.trim()) ioc_observables_json.destination_ip = customSc.ioc_ip.trim();

      const splitLines = (raw: string) =>
        raw
          .split(/[;\n]+/)
          .map((x) => x.trim())
          .filter(Boolean);

      const created = await apiPost<Scenario>(
        "simulation/scenarios",
        {
          scenario_key: customSc.scenario_key.trim().toLowerCase(),
          name: customSc.name.trim(),
          description: customSc.description.trim() || "Custom synthetic cyberattack sandbox exercise",
          difficulty_level: customSc.difficulty_level,
          scenario_type: customStages.length > 1 ? "multi_stage_campaign" : "custom",
          expected_category: customSc.expected_category,
          default_target: customSc.default_target.trim() || "NS-SRV-003",
          intensity: customSc.intensity,
          max_events: customSc.max_events,
          stages_json: customStages,
          affected_assets_json: customSc.affected_assets.split(",").map((s) => s.trim()).filter(Boolean),
          detection_opportunities_json: splitLines(customSc.detection_opportunities),
          response_opportunities_json: splitLines(customSc.response_opportunities),
          success_criteria_json: splitLines(customSc.success_criteria),
          failure_criteria_json: splitLines(customSc.failure_criteria),
          ioc_observables_json,
        },
        authHeaders,
      );
      pushToast({ tone: "success", title: "Custom synthetic scenario created", detail: created.key });
      setScenario(created.key);
      if (created.default_target) setTarget(created.default_target);
      setCreateOpen(false);
      refetchCatalog();
    } catch (err) {
      pushToast({ tone: "error", title: "Scenario creation failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteScenario(key: string) {
    if (authRequired && !analystToken) {
      setAuthModalOpen(true);
      return;
    }
    setBusy(`del-${key}`);
    try {
      await apiDelete(`simulation/scenarios/${key}`, authHeaders);
      pushToast({ tone: "info", title: "Scenario deleted", detail: key });
      if (scenario === key) setScenario("network_recon");
      refetchCatalog();
    } catch (err) {
      pushToast({ tone: "error", title: "Delete failed", detail: err instanceof ApiError ? err.detail : "Error" });
    } finally {
      setBusy(null);
    }
  }

  const status = simulation?.status ?? "idle";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="SECTOR 09 / CONTROLLED CYBERATTACK SIMULATION ENGINE"
        title="Simulation Control & Scenario Studio"
        description="Isolated educational sandbox generating controlled synthetic cyberattack sequences that propagate through the Digital Twin, Telemetry, Threat Detection, Incident Command, and Analytics modules."
        action={
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost" onClick={() => void openEvaluationReport()}>
              <ClipboardCheck className="h-3.5 w-3.5 text-emerald-glow" /> Evaluation Report
            </button>
            <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Scenario Editor
            </button>
          </div>
        }
      />

      <div className="rounded-lg border border-cyan-glow/30 bg-cyan-glow/5 px-4 py-2.5 text-xs text-cyan-glow/95">
        <ShieldAlert className="mr-2 inline h-4 w-4" />
        <strong>ISOLATED EDUCATIONAL SANDBOX:</strong> Zero external targets or live systems are touched. Simulated cyberattacks never represent actual real-world incidents.
      </div>

      {simulationError && (
        <div className="rounded-lg border border-rose-glow/40 bg-rose-glow/10 p-3 text-xs text-rose-glow">
          {simulationError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Exercise Status"
          value={status}
          hint={simulation?.active_stage ? `Stage: ${simulation.active_stage}` : `Ticks: ${simulation?.tick_count ?? 0} · Speed ${simulation?.speed_multiplier ?? speedMultiplier}x`}
          tone={status === "running" ? "cyan" : "amber"}
        />
        <KpiCard label="Events Processed" value={formatNumber(simulation?.events_processed)} tone="cyan" />
        <KpiCard label="Detections Flagged" value={formatNumber(simulation?.detections_created)} tone="rose" />
        <KpiCard label="Simulated Incidents" value={formatNumber(simulation?.incidents_created)} tone="violet" />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* Control Deck */}
        <Panel title="Simulation Controls" subtitle={simulation ? `Session ${simulation.session_uid} · ${simulation.scenario}` : "Loading session"}>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="simScenario">Scenario Selection</label>
                <select
                  id="simScenario"
                  className="input text-xs"
                  value={scenario}
                  onChange={(e) => {
                    const next = scenariosList.find((s) => s.key === e.target.value);
                    setScenario(e.target.value);
                    if (next?.default_target) setTarget(next.default_target);
                    if (next?.intensity) setIntensity(next.intensity);
                  }}
                >
                  {scenariosList.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name ?? s.title ?? s.key} ({s.difficulty_level ?? "intermediate"})
                    </option>
                  ))}
                  {scenariosList.length === 0 && <option value={scenario}>{scenario}</option>}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="simTarget">Entry Target Asset</label>
                <input
                  id="simTarget"
                  className="input font-mono text-xs"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="NS-GW-001"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="simSeed">Deterministic Seed</label>
                <input
                  id="simSeed"
                  type="number"
                  min={0}
                  className="input font-mono text-xs"
                  value={seed}
                  onChange={(e) => setSeed(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="label" htmlFor="simIntensity">Signal Intensity ({intensity.toFixed(1)}x)</label>
                <input
                  id="simIntensity"
                  type="range"
                  min={0.5}
                  max={5}
                  step={0.1}
                  value={intensity}
                  onChange={(e) => setIntensity(Number(e.target.value))}
                  className="mt-2 w-full accent-cyan-400"
                />
              </div>
            </div>

            {/* Speed Selector */}
            <div>
              <span className="label flex items-center gap-1.5">
                <Gauge className="h-3 w-3 text-cyan-glow" /> Playback Speed ({simulation?.speed_multiplier ?? speedMultiplier}x)
              </span>
              <div className="flex gap-1 rounded-lg border border-border/70 bg-void/50 p-1">
                {SPEEDS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => void changeSpeed(spd)}
                    className={`flex-1 rounded py-1 font-mono text-[11px] transition ${
                      (simulation?.speed_multiplier ?? speedMultiplier) === spd
                        ? "bg-cyan-glow/20 text-cyan-glow"
                        : "text-muted hover:text-ice"
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            </div>

            {/* Core Simulation Controls: Start, Pause, Resume, Stop, Step, Replay, Reset */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className="btn-primary"
                disabled={busy !== null || status === "running"}
                onClick={() => control("start")}
              >
                <Play className="h-3.5 w-3.5" /> {busy === "start" ? "Starting..." : "Start"}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy !== null || status !== "running"}
                onClick={() => control("pause")}
              >
                <Pause className="h-3.5 w-3.5" /> {busy === "pause" ? "Pausing..." : "Pause"}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy !== null || status !== "paused"}
                onClick={() => control("resume")}
              >
                <Activity className="h-3.5 w-3.5" /> {busy === "resume" ? "Resuming..." : "Resume"}
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={busy !== null || (status !== "running" && status !== "paused")}
                onClick={() => control("stop")}
              >
                <Square className="h-3.5 w-3.5" /> {busy === "stop" ? "Stopping..." : "Stop"}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy !== null}
                onClick={() => control("step")}
                title="Advance simulation engine by 1 discrete deterministic tick"
              >
                <FastForward className="h-3.5 w-3.5 text-cyan-glow" /> {busy === "step" ? "Stepping..." : "Step 1 Tick"}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy !== null}
                onClick={() => control("replay")}
                title="Replay session cleanly from tick 0 with identical seed"
              >
                <RefreshCw className="h-3.5 w-3.5 text-emerald-glow" /> {busy === "replay" ? "Replaying..." : "Replay"}
              </button>
            </div>
            <button
              type="button"
              className="btn-ghost w-full border-rose-glow/30 text-rose-glow hover:bg-rose-glow/10"
              disabled={busy !== null}
              onClick={() => control("reset")}
            >
              <RotateCcw className="h-3.5 w-3.5" /> {busy === "reset" ? "Resetting..." : "Reset Sandbox Environment"}
            </button>

            {feedback && (
              <p
                className={`rounded-lg border p-2.5 text-[11px] ${
                  feedback.ok
                    ? "border-emerald-glow/35 bg-emerald-glow/10 text-emerald-glow"
                    : "border-rose-glow/35 bg-rose-glow/10 text-rose-glow"
                }`}
              >
                {feedback.text}
              </p>
            )}

            <div className="grid grid-cols-3 gap-1.5 pt-1 text-center font-mono text-[10px]">
              <Link href="/network" className="rounded border border-border/60 bg-void/40 py-1.5 text-cyan-glow hover:border-cyan-glow/40">
                <Network className="mx-auto mb-0.5 h-3 w-3" /> 3D Twin
              </Link>
              <Link href="/incidents" className="rounded border border-border/60 bg-void/40 py-1.5 text-rose-glow hover:border-rose-glow/40">
                Incidents
              </Link>
              <Link href="/intelligence" className="rounded border border-border/60 bg-void/40 py-1.5 text-emerald-glow hover:border-emerald-glow/40">
                AI Analyst
              </Link>
            </div>
          </div>
        </Panel>

        {/* Scenario Catalog with Difficulty Filtering */}
        <Panel
          title="Controlled Cyberattack Scenario Library"
          subtitle="Select a scenario to inspect initial state, event timeline, detection opportunities, and pass/fail criteria"
          className="xl:col-span-2"
          action={
            <div className="flex flex-wrap gap-1 rounded-lg border border-border/70 bg-void/50 p-0.5 text-[10px] font-mono">
              {(["all", "beginner", "intermediate", "advanced", "expert"] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficultyFilter(lvl)}
                  className={`rounded px-2 py-1 uppercase transition ${
                    difficultyFilter === lvl ? "bg-cyan-glow/20 text-cyan-glow" : "text-muted hover:text-ice"
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          }
        >
          <div className="grid max-h-[440px] grid-cols-1 gap-3 overflow-y-auto pr-1 md:grid-cols-2">
            {filteredScenarios.map((s) => (
              <div
                key={s.key}
                onClick={() => {
                  setScenario(s.key);
                  if (s.default_target) setTarget(s.default_target);
                  if (s.intensity) setIntensity(s.intensity);
                }}
                className={`cursor-pointer rounded-lg border p-3.5 text-left transition ${
                  scenario === s.key
                    ? "border-cyan-glow/55 bg-cyan-glow/10 shadow-glow"
                    : "border-border/70 bg-void/40 hover:border-cyan-glow/30"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-ice">
                    <Zap className="h-3.5 w-3.5 shrink-0 text-cyan-glow" /> {s.name ?? s.title ?? s.key}
                  </p>
                  <div className="flex shrink-0 items-center gap-1">
                    {s.difficulty_level && <Badge value={s.difficulty_level} />}
                    {s.is_builtin === false && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteScenario(s.key);
                        }}
                        className="rounded p-1 text-rose-glow/80 hover:bg-rose-glow/15"
                        title="Delete custom scenario"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{s.description}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-cyan-glow/85">
                  <span>target: {s.default_target}</span>
                  <span>{(s.stages_json ?? []).length || 1} timeline stage(s)</span>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Selected Scenario Briefing: Initial State, Event Timeline, Detection/Response Opportunities, Success/Failure */}
      {selectedScenario && (
        <Panel
          title={`Scenario Briefing · ${selectedScenario.name ?? selectedScenario.key}`}
          subtitle="Structured synthetic exercise parameters, MITRE timeline, detection/response opportunities & grading conditions"
          action={<Badge value={selectedScenario.difficulty_level ?? "intermediate"} />}
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="space-y-3 rounded-lg border border-border/70 bg-void/40 p-3.5 text-xs">
              <div>
                <p className="label">Initial Environment State</p>
                <div className="space-y-1 font-mono text-[11px] text-ice/85">
                  {Object.entries(selectedScenario.initial_state_json ?? {}).map(([k, v]) => (
                    <p key={k}>
                      <span className="text-muted">{k}:</span> {String(v)}
                    </p>
                  ))}
                  {Object.keys(selectedScenario.initial_state_json ?? {}).length === 0 && (
                    <p className="text-muted">Healthy enterprise topology baseline.</p>
                  )}
                </div>
              </div>
              <div>
                <p className="label">Affected Assets</p>
                <div className="flex flex-wrap gap-1.5">
                  {(selectedScenario.affected_assets_json ?? [selectedScenario.default_target]).map((code) => (
                    <span key={code} className="chip border-cyan-glow/30 bg-cyan-glow/10 font-mono text-cyan-glow">
                      {code}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <p className="label text-emerald-glow">Success Conditions</p>
                <ul className="list-disc space-y-1 pl-4 text-[11px] text-ice/85">
                  {(selectedScenario.success_criteria_json ?? []).map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="label text-rose-glow">Failure Conditions</p>
                <ul className="list-disc space-y-1 pl-4 text-[11px] text-ice/85">
                  {(selectedScenario.failure_criteria_json ?? []).map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="space-y-2.5 lg:col-span-2">
              <p className="label">Timeline of Synthetic Events ({(selectedScenario.stages_json ?? []).length} stages)</p>
              <div className="space-y-2">
                {(selectedScenario.stages_json ?? []).map((st, idx) => (
                  <div key={st.stage_id ?? idx} className="rounded-lg border border-border/70 bg-void/50 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ice">
                        Stage {st.tick_offset ?? idx + 1}: {st.title ?? st.stage_id}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {st.target_code && <span className="font-mono text-[10px] text-cyan-glow">{st.target_code}</span>}
                        {st.mitre_technique && <span className="font-mono text-[10px] text-amber-glow">{st.mitre_technique}</span>}
                        {st.severity && <Badge value={st.severity} />}
                      </div>
                    </div>
                    <div className="mt-1.5 grid grid-cols-1 gap-2 text-[11px] text-muted sm:grid-cols-2">
                      <p><span className="text-cyan-glow">Detect:</span> {st.detection_opportunity ?? st.category}</p>
                      <p><span className="text-emerald-glow">Defend:</span> {st.defensive_opportunity ?? "Isolate or monitor target"}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                <div className="rounded-lg border border-cyan-glow/25 bg-cyan-glow/5 p-3 text-xs">
                  <p className="label text-cyan-glow">Detection Opportunities</p>
                  <ul className="list-disc space-y-1 pl-4 text-[11px] text-ice/85">
                    {(selectedScenario.detection_opportunities_json ?? []).map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-lg border border-emerald-glow/25 bg-emerald-glow/5 p-3 text-xs">
                  <p className="label text-emerald-glow">Defensive Response Opportunities</p>
                  <ul className="list-disc space-y-1 pl-4 text-[11px] text-ice/85">
                    {(selectedScenario.response_opportunities_json ?? []).map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </Panel>
      )}

      {/* Historical Simulation Runs with Replay & Final Report access */}
      <Panel title="Historical Simulation Runs & Reports" subtitle="Deterministic exercises with Replay and Final Evaluation Report scoring" bodyClassName="p-0">
        {!runsData || runsData.items.length === 0 ? (
          <EmptyState message="No historical simulation sessions recorded yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Session UID</th>
                  <th>Scenario</th>
                  <th>Status</th>
                  <th>Ticks / Speed</th>
                  <th>Detections</th>
                  <th>Outcome</th>
                  <th>Started</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {runsData.items.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono text-cyan-glow">{r.session_uid}</td>
                    <td className="font-mono text-ice">{r.scenario}</td>
                    <td><Badge value={r.status} /></td>
                    <td className="font-mono text-muted">{r.tick_count} @ {r.speed_multiplier ?? 1}x</td>
                    <td className="font-mono text-amber-glow">{r.detections_created}</td>
                    <td>
                      {r.outcome ? (
                        <Badge value={r.outcome} label={`${r.outcome} (${r.defense_score ?? 0}%)`} />
                      ) : (
                        <span className="font-mono text-[10px] text-muted">Active / Pending</span>
                      )}
                    </td>
                    <td className="font-mono text-[10px] text-muted">{formatTime(r.started_at)}</td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openEvaluationReport(r.id)}
                          className="btn-ghost px-2 py-1 text-[10px]"
                        >
                          <Award className="h-3 w-3 text-emerald-glow" /> Report
                        </button>
                        <button
                          type="button"
                          onClick={() => void replayHistoricalRun(r.id, r.seed)}
                          disabled={busy !== null}
                          className="btn-ghost px-2 py-1 text-[10px]"
                        >
                          <RefreshCw className="h-3 w-3 text-cyan-glow" /> Replay
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="Live WebSocket Event Stream"
        subtitle="Real-time backend broadcasts propagated from Central Simulation Engine across all platform modules"
        bodyClassName="p-0"
      >
        {liveEvents.length === 0 ? (
          <div className="flex min-h-[140px] items-center justify-center gap-2 text-xs text-muted">
            <Settings2 className="h-4 w-4 text-cyan-glow/60" /> Waiting for live backend events...
          </div>
        ) : (
          <div className="max-h-[280px] divide-y divide-border/40 overflow-y-auto">
            {liveEvents.map((ev) => (
              <div key={ev.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 font-mono text-[10px]">
                <div className="flex items-center gap-2">
                  <span className="chip border-cyan-glow/30 bg-cyan-glow/10 text-cyan-glow">{ev.type}</span>
                  <span className="text-muted">channel: {ev.channel ?? ev.type}</span>
                </div>
                <span className="max-w-[60%] truncate text-ice/75">{JSON.stringify(ev.data ?? {})}</span>
                <span className="text-muted">{formatTime(ev.timestamp)}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {/* Interactive Custom Scenario Editor Modal */}
      <Modal
        open={createOpen}
        title="Custom Synthetic Scenario Editor"
        subtitle="Build configurable educational cyberattack exercises with custom timeline stages, affected assets, and grading rules."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateScenario} className="max-h-[75vh] space-y-3 overflow-y-auto pr-1 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="scKey">Scenario Key</label>
              <input
                id="scKey"
                required
                pattern="^[a-z0-9][a-z0-9_-]*$"
                className="input font-mono text-xs"
                value={customSc.scenario_key}
                onChange={(e) => setCustomSc({ ...customSc, scenario_key: e.target.value })}
                placeholder="custom_lateral_drill"
              />
            </div>
            <div>
              <label className="label" htmlFor="scDiff">Difficulty Level</label>
              <select
                id="scDiff"
                className="input text-xs"
                value={customSc.difficulty_level}
                onChange={(e) => setCustomSc({ ...customSc, difficulty_level: e.target.value as typeof customSc.difficulty_level })}
              >
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
                <option value="expert">Expert</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="scName">Display Name</label>
              <input
                id="scName"
                required
                className="input text-xs"
                value={customSc.name}
                onChange={(e) => setCustomSc({ ...customSc, name: e.target.value })}
                placeholder="Custom East-West Lateral Exercise"
              />
            </div>
            <div>
              <label className="label" htmlFor="scTarget">Default Entry Node</label>
              <input
                id="scTarget"
                className="input font-mono text-xs"
                value={customSc.default_target}
                onChange={(e) => setCustomSc({ ...customSc, default_target: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label className="label" htmlFor="scDesc">Description</label>
            <textarea
              id="scDesc"
              rows={2}
              className="input text-xs"
              value={customSc.description}
              onChange={(e) => setCustomSc({ ...customSc, description: e.target.value })}
              placeholder="Educational objectives and simulated threat path"
            />
          </div>

          {/* Multi-Stage Event Timeline Builder */}
          <div className="space-y-2 rounded-lg border border-border/70 bg-void/40 p-3">
            <div className="flex items-center justify-between">
              <span className="label mb-0">Timeline of Synthetic Events ({customStages.length})</span>
              <button
                type="button"
                className="btn-ghost px-2 py-1 text-[10px]"
                onClick={() =>
                  setCustomStages((prev) => [
                    ...prev,
                    {
                      stage_id: `stage_${prev.length + 1}`,
                      tick_offset: prev.length + 1,
                      title: `Follow-on Stage ${prev.length + 1}`,
                      vector: "exfiltration_surge",
                      target_code: customSc.default_target || "NS-DB-001",
                      severity: "CRITICAL",
                      mitre_technique: "T1041",
                    },
                  ])
                }
              >
                + Add Stage
              </button>
            </div>
            {customStages.map((st, idx) => (
              <div key={idx} className="grid grid-cols-3 gap-2 rounded border border-border/50 bg-surface/60 p-2">
                <input
                  value={st.title ?? ""}
                  onChange={(e) =>
                    setCustomStages((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                  }
                  placeholder="Stage title"
                  className="input text-[11px]"
                />
                <select
                  value={st.vector ?? "credential_storm"}
                  onChange={(e) =>
                    setCustomStages((prev) => prev.map((x, i) => (i === idx ? { ...x, vector: e.target.value } : x)))
                  }
                  className="input text-[11px]"
                >
                  <option value="network_flood">Recon / Network Flood</option>
                  <option value="credential_storm">Auth / Brute Force</option>
                  <option value="resource_hijack">Malware / Ransomware Compute</option>
                  <option value="exfiltration_surge">Data Exfiltration Surge</option>
                  <option value="packet_loss_anomaly">Packet Loss / Disruption</option>
                </select>
                <input
                  value={st.target_code ?? ""}
                  onChange={(e) =>
                    setCustomStages((prev) => prev.map((x, i) => (i === idx ? { ...x, target_code: e.target.value } : x)))
                  }
                  placeholder="Target NS-SRV-003"
                  className="input font-mono text-[11px]"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="scAffected">Affected Assets (comma-separated)</label>
              <input
                id="scAffected"
                className="input font-mono text-xs"
                value={customSc.affected_assets}
                onChange={(e) => setCustomSc({ ...customSc, affected_assets: e.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="scDomain">Synthetic IOC Domain (optional)</label>
              <input
                id="scDomain"
                className="input font-mono text-xs"
                value={customSc.ioc_domain}
                onChange={(e) => setCustomSc({ ...customSc, ioc_domain: e.target.value })}
                placeholder="c2-sim.nexus.invalid"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="scSuccess">Success Criteria (; separated)</label>
              <textarea
                id="scSuccess"
                rows={2}
                className="input text-[11px]"
                value={customSc.success_criteria}
                onChange={(e) => setCustomSc({ ...customSc, success_criteria: e.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="scFailure">Failure Criteria (; separated)</label>
              <textarea
                id="scFailure"
                rows={2}
                className="input text-[11px]"
                value={customSc.failure_criteria}
                onChange={(e) => setCustomSc({ ...customSc, failure_criteria: e.target.value })}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy !== null}>Save Exercise Scenario</button>
          </div>
        </form>
      </Modal>

      {/* Final Sandbox Evaluation Report Drawer */}
      <Drawer
        open={reportOpen}
        title={report ? `Evaluation Report · ${report.scenario_name}` : "Simulation Evaluation Report"}
        subtitle={report ? `Session ${report.session_uid} · Difficulty ${report.difficulty_level}` : ""}
        onClose={() => setReportOpen(false)}
      >
        {report && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-cyan-glow/30 bg-cyan-glow/5 p-3 text-[11px] text-cyan-glow">
              {report.synthetic_disclaimer}
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border/70 bg-void/50 p-4 sm:grid-cols-4">
              <div>
                <span className="font-mono text-[10px] text-muted">GRADE</span>
                <div className="mt-1"><Badge value={report.outcome} /></div>
              </div>
              <div>
                <span className="font-mono text-[10px] text-muted">DEFENSE SCORE</span>
                <p className="mt-1 font-mono text-xl font-bold text-amber-glow">{report.defense_score}/100</p>
              </div>
              <div>
                <span className="font-mono text-[10px] text-muted">DETECTION RATE</span>
                <p className="mt-1 font-mono text-base text-cyan-glow">{report.detection_rate_pct}%</p>
              </div>
              <div>
                <span className="font-mono text-[10px] text-muted">CONTAINMENT</span>
                <p className="mt-1 font-mono text-base text-emerald-glow">{report.containment_coverage_pct}%</p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-emerald-glow/25 bg-emerald-glow/5 p-3">
                <p className="label text-emerald-glow">Success Conditions</p>
                <div className="space-y-1.5">
                  {report.success_conditions_evaluated.map((s, i) => (
                    <div key={i} className="flex items-start gap-2">
                      {s.met ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-glow" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
                      )}
                      <div>
                        <p className="text-ice/90">{s.criterion}</p>
                        <p className="text-[10px] text-muted">{s.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-rose-glow/25 bg-rose-glow/5 p-3">
                <p className="label text-rose-glow">Failure Conditions</p>
                <div className="space-y-1.5">
                  {report.failure_conditions_triggered.map((f, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <ShieldAlert className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${f.triggered ? "text-rose-glow" : "text-muted"}`} />
                      <div>
                        <p className="text-ice/90">{f.criterion}</p>
                        <p className="text-[10px] text-muted">{f.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <p className="label">Executed Synthetic Event Timeline ({report.timeline_execution.length})</p>
              {report.timeline_execution.length === 0 ? (
                <p className="text-[11px] text-muted">No session events recorded yet.</p>
              ) : (
                <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {report.timeline_execution.map((ev) => (
                    <div key={ev.event_uid} className="flex items-center justify-between gap-2 rounded border border-border/60 bg-void/40 px-3 py-2 font-mono text-[10px]">
                      <div className="flex items-center gap-2">
                        <span className="text-cyan-glow">{ev.node_code}</span>
                        <span className="text-ice/80">{ev.scenario_tag}</span>
                        {ev.detected && <Badge value={ev.severity} label={ev.detection_uid ?? "FLAGGED"} />}
                      </div>
                      <span className="text-muted">{formatTime(ev.timestamp)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Drawer>
      <div className="mt-4">
        <PageCinematicStrip
          title="Simulation Powers & FX"
          actions={[
            { kind: "split", label: "Reality Split" },
            { kind: "rewind", label: "Reality Rewind" },
            { kind: "shift", label: "Multiverse Shift" },
            { kind: "constellation", label: "Constellation Map" },
            { kind: "portal", label: "Portal Jump" },
            { kind: "experience", id: "timeline", label: "Timeline Divergence" },
            { kind: "zero-hour", label: "Zero Hour" },
          ]}
        />
      </div>
    </div>
  );
}
