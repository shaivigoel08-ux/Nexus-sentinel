"use client";

import { useState } from "react";
import { Activity, Pause, Play, RotateCcw, Settings2, Zap } from "lucide-react";
import { apiPost, ApiError } from "@/services/api";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  KpiCard,
  PageHeader,
  Panel,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { Scenario, SimulationStatus } from "@/types/sentinel";
import { useApi } from "@/hooks/useApi";

export default function SimulationPage() {
  const { simulation, simulationError, refreshSimulation, liveEvents, refresh } = useSentinel();
  const { data: catalog } = useApi<{ scenarios: Scenario[] }>("simulation/scenarios");
  const [scenario, setScenario] = useState("credential_storm");
  const [target, setTarget] = useState("NS-SRV-003");
  const [seed, setSeed] = useState(42);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  async function control(action: "start" | "pause" | "resume" | "reset") {
    setBusy(action);
    setFeedback(null);
    try {
      const body =
        action === "start"
          ? { scenario, target_node_code: target || null, seed }
          : action === "reset"
            ? { seed }
            : {};
      const result = await apiPost<SimulationStatus>(`simulation/${action}`, body);
      setFeedback({ ok: true, text: `Simulation ${action} succeeded (${result.status}).` });
      await refreshSimulation();
      refresh();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof ApiError ? err.detail : "Simulation control failed" });
    } finally {
      setBusy(null);
    }
  }

  const status = simulation?.status ?? "idle";

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 07 / SYNTHETIC ATTACK SIMULATION"
        title="Simulation Control"
        description="Start, pause, resume, and reset deterministic attack scenarios. Each tick generates synthetic background telemetry plus a targeted anomaly that flows through the real ML and incident pipeline."
      />

      {simulationError && (
        <div className="mb-5 rounded-lg border border-rose-glow/40 bg-rose-glow/10 p-3 text-xs text-rose-glow">
          {simulationError}
        </div>
      )}

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Session Status" value={status} tone={status === "running" ? "cyan" : "amber"} />
        <KpiCard label="Events Processed" value={formatNumber(simulation?.events_processed)} tone="cyan" />
        <KpiCard label="Detections" value={formatNumber(simulation?.detections_created)} tone="rose" />
        <KpiCard label="Incidents" value={formatNumber(simulation?.incidents_created)} tone="violet" />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Panel title="Lifecycle Controls" subtitle={simulation ? `Session ${simulation.session_uid} · scenario ${simulation.scenario}` : "Loading session"}>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="simScenario">Scenario</label>
                <select
                  id="simScenario"
                  className="input text-xs"
                  value={scenario}
                  onChange={(e) => {
                    const next = catalog?.scenarios.find((s) => s.key === e.target.value);
                    setScenario(e.target.value);
                    if (next?.default_target) setTarget(next.default_target);
                  }}
                >
                  {(catalog?.scenarios ?? []).map((s) => (
                    <option key={s.key} value={s.key}>{s.name ?? s.title ?? s.key} ({s.key})</option>
                  ))}
                  {!catalog && <option value={scenario}>{scenario}</option>}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="simTarget">Target Node Code</label>
                <input
                  id="simTarget"
                  className="input font-mono text-xs"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="NS-SRV-003"
                />
              </div>
            </div>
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
                disabled={busy !== null}
                onClick={() => control("reset")}
              >
                <RotateCcw className="h-3.5 w-3.5" /> {busy === "reset" ? "Resetting..." : "Reset Environment"}
              </button>
            </div>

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

            {simulation && (
              <div className="rounded-lg border border-border/60 bg-void/40 p-3 space-y-1.5 font-mono text-[10px] text-muted">
                <div className="flex justify-between"><span>Tick interval</span><span className="text-ice/80">{simulation.tick_seconds}s</span></div>
                <div className="flex justify-between"><span>Active incidents</span><span className="text-ice/80">{simulation.active_incidents}</span></div>
                <div className="flex justify-between"><span>Isolated nodes</span><span className="text-ice/80">{simulation.isolated_nodes}</span></div>
                <div className="flex justify-between"><span>Started at</span><span className="text-ice/80">{formatTime(simulation.started_at)}</span></div>
              </div>
            )}
          </div>
        </Panel>

        <Panel title="Scenario Catalog" subtitle="Deterministic synthetic threat profiles" className="xl:col-span-2">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {(catalog?.scenarios ?? []).map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setScenario(s.key);
                  if (s.default_target) setTarget(s.default_target);
                }}
                className={`rounded-lg border p-3.5 text-left transition ${
                  scenario === s.key
                    ? "border-cyan-glow/50 bg-cyan-glow/10 shadow-glow"
                    : "border-border/70 bg-void/40 hover:border-cyan-glow/30"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-xs font-semibold text-ice">
                    <Zap className="h-3.5 w-3.5 text-cyan-glow" /> {s.name ?? s.title ?? s.key}
                  </p>
                  <Badge value={scenario === s.key ? "selected" : "idle"} label={scenario === s.key ? "SELECTED" : "AVAILABLE"} />
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{s.description}</p>
                <p className="mt-2 font-mono text-[10px] text-cyan-glow/80">default target: {s.default_target}</p>
              </button>
            ))}
          </div>
        </Panel>
      </div>

      <Panel
        title="Live WebSocket Event Stream"
        subtitle="Real-time backend broadcasts from simulation, telemetry, detection and response engines"
        className="mt-5"
        bodyClassName="p-0"
      >
        {liveEvents.length === 0 ? (
          <div className="flex min-h-[140px] items-center justify-center gap-2 text-xs text-muted">
            <Settings2 className="h-4 w-4 text-cyan-glow/60" /> Waiting for live backend events...
          </div>
        ) : (
          <div className="max-h-[320px] divide-y divide-border/40 overflow-y-auto">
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
    </div>
  );
}
