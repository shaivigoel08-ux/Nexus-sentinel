"use client";

import React, { useMemo, useState } from "react";
import { GitBranch } from "lucide-react";
import { useSentinel } from "@/contexts/SentinelContext";

interface TimelineBranch {
  id: string;
  title: string;
  probability: number;
  color: string;
  status: "contained" | "diverging" | "baseline";
  detail: string;
  path: string;
  endpoint: { x: number; y: number };
}

export function TimelineDivergenceView() {
  const { attackPaths, liveEvents } = useSentinel();
  const [selectedId, setSelectedId] = useState<string>("branch-prime");
  const [threshold, setThreshold] = useState(40);

  const branches = useMemo<TimelineBranch[]>(() => {
    const liveCount = liveEvents.length;
    const hasAttackPath = attackPaths.length > 0;
    return [
      {
        id: "branch-prime",
        title: "Prime Baseline · Sacred Telemetry",
        probability: 100,
        color: "#39E6FF",
        status: "baseline",
        detail: `Nominal Nexus Sentinel operating trajectory. ${liveCount} live event(s) currently observed on bus.`,
        path: "M 40 150 L 660 150",
        endpoint: { x: 660, y: 150 },
      },
      {
        id: "branch-alpha",
        title: hasAttackPath
          ? `Alpha · ${attackPaths[0].scenario ?? "Live Attack Path"}`
          : "Alpha · Lateral Escalation Vector",
        probability: Math.min(92, 68 + attackPaths.length * 6),
        color: "#FF365F",
        status: "diverging",
        detail: hasAttackPath
          ? `Derived from active overlay nodes: ${attackPaths[0].nodes.join(" → ")}.`
          : "Simulated credential pivot branching from edge gateway toward internal compute tier.",
        path: "M 180 150 C 260 150, 300 62, 430 62 L 620 48",
        endpoint: { x: 620, y: 48 },
      },
      {
        id: "branch-beta",
        title: "Beta · Autonomous SOAR Containment",
        probability: 74,
        color: "#39E6FF",
        status: "contained",
        detail: "Automated isolation playbook reroutes suspicious traffic into sandbox quarantine subnet.",
        path: "M 260 150 C 330 150, 380 232, 500 232 L 635 232",
        endpoint: { x: 635, y: 232 },
      },
      {
        id: "branch-gamma",
        title: "Gamma · Shadow Beacon Drift",
        probability: 38,
        color: "#F59E0B",
        status: "diverging",
        detail: "Low-signal timing anomaly projected to persist if telemetry sampling frequency drops.",
        path: "M 340 150 C 410 150, 440 105, 535 102 L 645 96",
        endpoint: { x: 645, y: 96 },
      },
    ];
  }, [attackPaths, liveEvents.length]);

  const visibleBranches = branches.filter(
    (b) => b.id === "branch-prime" || b.probability >= threshold,
  );
  const activeBranch =
    branches.find((b) => b.id === selectedId) ?? branches[0];

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-lg border border-[#252A4A] bg-[#070711] p-3">
        <div className="nsx-hud-grid pointer-events-none absolute inset-0 opacity-30" />
        <svg
          viewBox="0 0 700 290"
          className="relative h-[260px] w-full"
          role="img"
          aria-label="Timeline divergence branching visualization"
        >
          {/* Time ticks */}
          {[100, 220, 340, 460, 580].map((x, idx) => (
            <g key={x}>
              <line
                x1={x}
                y1={20}
                x2={x}
                y2={265}
                stroke="#252A4A"
                strokeDasharray="4 6"
              />
              <text
                x={x}
                y={280}
                textAnchor="middle"
                fill="#6D7196"
                fontSize="10"
                fontFamily="monospace"
              >
                T+{idx * 15}m
              </text>
            </g>
          ))}

          {/* Branches */}
          {visibleBranches.map((branch) => {
            const selected = branch.id === activeBranch.id;
            return (
              <g
                key={branch.id}
                onClick={() => setSelectedId(branch.id)}
                className="cursor-pointer"
              >
                <path
                  d={branch.path}
                  fill="none"
                  stroke={branch.color}
                  strokeWidth={selected ? 4 : 2.2}
                  strokeOpacity={selected ? 1 : 0.65}
                  className={branch.status === "diverging" ? "nsx-dash-flow" : ""}
                />
                <circle
                  cx={branch.endpoint.x}
                  cy={branch.endpoint.y}
                  r={selected ? 8 : 5.5}
                  fill={branch.color}
                  stroke="#070711"
                  strokeWidth="2"
                />
                <text
                  x={branch.endpoint.x - 10}
                  y={branch.endpoint.y - 12}
                  textAnchor="end"
                  fill={branch.color}
                  fontSize="10"
                  fontFamily="monospace"
                  fontWeight={selected ? "700" : "500"}
                >
                  {branch.probability}%
                </text>
              </g>
            );
          })}

          {/* Nexus anchor nodes along prime timeline */}
          {[40, 180, 260, 340].map((x) => (
            <circle
              key={x}
              cx={x}
              cy={150}
              r={5}
              fill="#070711"
              stroke="#39E6FF"
              strokeWidth="2"
            />
          ))}
        </svg>
      </div>

      {/* Controls & scrubber */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#252A4A] bg-[#0D1024] px-4 py-3 font-mono text-xs">
        <div className="flex items-center gap-2 text-[#39E6FF]">
          <GitBranch className="h-4 w-4" />
          <span>MIN DIVERGENCE THRESHOLD: {threshold}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={90}
          step={5}
          value={threshold}
          onChange={(e) => setThreshold(Number(e.target.value))}
          aria-label="Minimum divergence threshold"
          className="h-1.5 w-44 accent-[#39E6FF]"
        />
      </div>

      {/* Branch cards */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {branches.map((branch) => {
          const active = branch.id === activeBranch.id;
          return (
            <button
              key={branch.id}
              type="button"
              onClick={() => setSelectedId(branch.id)}
              className={`rounded-lg border p-3 text-left transition ${
                active
                  ? "border-[#39E6FF]/65 bg-[#181C38]"
                  : "border-[#252A4A] bg-[#0B0D1D] hover:border-[#39E6FF]/35"
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                <span className="font-bold uppercase" style={{ color: branch.color }}>
                  {branch.status}
                </span>
                <span className="text-[#F3F2FF]">{branch.probability}%</span>
              </div>
              <p className="mt-1 text-xs font-semibold text-[#F3F2FF]">{branch.title}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[#9295B5]">{branch.detail}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
