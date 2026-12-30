"use client";

import React, { useState } from "react";
import { Activity, Cpu } from "lucide-react";
import { useSentinel } from "@/contexts/SentinelContext";

type CoreMode = "idle" | "scanning" | "analysis" | "overclock";

const MODE_META: Record<
  CoreMode,
  { label: string; color: string; spinA: string; spinB: string; throughput: string; detail: string }
> = {
  idle: {
    label: "Standby",
    color: "#39E6FF",
    spinA: "nsx-spin-slow",
    spinB: "nsx-spin-ccw-slow",
    throughput: "1.4k ev/s",
    detail: "Low-power neural sentinel watch loop.",
  },
  scanning: {
    label: "Scanning",
    color: "#39E6FF",
    spinA: "nsx-spin-med",
    spinB: "nsx-spin-ccw-med",
    throughput: "8.9k ev/s",
    detail: "Active cross-zone feature extraction sweep.",
  },
  analysis: {
    label: "Deep Analysis",
    color: "#D34BFF",
    spinA: "nsx-spin-med",
    spinB: "nsx-spin-ccw-fast",
    throughput: "24.2k ev/s",
    detail: "Anomaly correlation and causal graph inference.",
  },
  overclock: {
    label: "Overclock",
    color: "#F59E0B",
    spinA: "nsx-spin-fast",
    spinB: "nsx-spin-ccw-fast",
    throughput: "61.0k ev/s",
    detail: "Maximum heuristic depth during high-severity events.",
  },
};

export function AiIntelligenceCore() {
  const { connectionState, globalPosture, liveEvents, simulation } = useSentinel();
  const [mode, setMode] = useState<CoreMode>("scanning");
  const meta = MODE_META[mode];

  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
      <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-lg border border-[#252A4A] bg-[#070711] p-6 md:col-span-7">
        <div className="nsx-hud-grid pointer-events-none absolute inset-0 opacity-35" />

        <div className="relative flex h-64 w-64 items-center justify-center">
          {/* Outer orbital ring */}
          <svg
            viewBox="0 0 260 260"
            className={`${meta.spinA} pointer-events-none absolute inset-0 h-full w-full`}
            aria-hidden="true"
          >
            <circle
              cx="130"
              cy="130"
              r="118"
              fill="none"
              stroke={meta.color}
              strokeOpacity="0.45"
              strokeWidth="1.5"
              strokeDasharray="22 10 4 10"
            />
            {[0, 60, 120, 180, 240, 300].map((deg) => (
              <circle
                key={deg}
                cx="130"
                cy="12"
                r="4"
                fill={meta.color}
                transform={`rotate(${deg} 130 130)`}
              />
            ))}
          </svg>

          {/* Counter-rotating synaptic matrix */}
          <svg
            viewBox="0 0 260 260"
            className={`${meta.spinB} pointer-events-none absolute inset-0 h-full w-full`}
            aria-hidden="true"
          >
            <circle
              cx="130"
              cy="130"
              r="90"
              fill="none"
              stroke={meta.color}
              strokeOpacity="0.6"
              strokeWidth="2.5"
              strokeDasharray="16 14"
            />
            <polygon
              points="130,52 198,170 62,170"
              fill="none"
              stroke={meta.color}
              strokeOpacity="0.55"
              strokeWidth="1.5"
            />
            <polygon
              points="130,208 62,90 198,90"
              fill="none"
              stroke="#F3F2FF"
              strokeOpacity="0.3"
              strokeWidth="1"
            />
          </svg>

          {/* Luminous core */}
          <div
            className="nsx-pulse-glow flex h-24 w-24 items-center justify-center rounded-full border-2"
            style={{
              borderColor: meta.color,
              background: `radial-gradient(circle, ${meta.color}66 0%, #04120c 72%)`,
              boxShadow: `0 0 42px ${meta.color}66`,
            }}
          >
            <Cpu className="h-9 w-9" style={{ color: meta.color }} />
          </div>
        </div>

        <p
          className="mt-4 font-mono text-xs font-bold uppercase tracking-[0.22em]"
          style={{ color: meta.color }}
        >
          AI CORE // {meta.label}
        </p>
        <p className="mt-1 text-center text-[11px] text-[#9295B5]">{meta.detail}</p>
      </div>

      <div className="flex flex-col justify-between space-y-4 rounded-lg border border-[#252A4A] bg-[#0D1024] p-4 font-mono text-xs md:col-span-5">
        <div className="space-y-2.5">
          <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#39E6FF]">
            <Activity className="h-3.5 w-3.5" />
            <span>Core Operating Mode</span>
          </p>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(MODE_META) as CoreMode[]).map((id) => {
              const active = mode === id;
              const m = MODE_META[id];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMode(id)}
                  className={`rounded-md border px-2.5 py-2 text-[10px] font-semibold uppercase tracking-[0.1em] transition ${
                    active
                      ? "bg-[#191E3D] text-[#F3F2FF]"
                      : "border-[#252A4A] bg-[#070711] text-[#9295B5] hover:text-[#F3F2FF]"
                  }`}
                  style={active ? { borderColor: m.color, color: m.color } : undefined}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 rounded border border-[#252A4A] bg-[#070711] p-3 text-[11px]">
          <div className="flex justify-between">
            <span className="text-[#9295B5]">WS TELEMETRY</span>
            <span className="text-[#39E6FF]">{connectionState.toUpperCase()}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9295B5]">POSTURE</span>
            <span className="text-[#F3F2FF]">{globalPosture?.security_posture ?? "OPTIMAL"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9295B5]">SIM STATE</span>
            <span className="text-[#F3F2FF]">{simulation?.status?.toUpperCase() ?? "IDLE"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9295B5]">LIVE BUFFER</span>
            <span className="text-[#39E6FF]">{liveEvents.length} events</span>
          </div>
          <div className="flex justify-between border-t border-[#252A4A] pt-2">
            <span className="text-[#9295B5]">EST. THROUGHPUT</span>
            <span style={{ color: meta.color }}>{meta.throughput}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
