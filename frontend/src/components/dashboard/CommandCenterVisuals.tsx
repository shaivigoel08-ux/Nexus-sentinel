"use client";

import React from "react";
import Link from "next/link";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: "#081226",
    border: "1px solid #1e3a6e",
    borderRadius: "8px",
    fontSize: "11px",
    fontFamily: "var(--font-mono)",
    color: "#e8eef7",
    padding: "6px 10px",
  },
};

export function MockupKpiCard({
  label,
  value,
  meta,
  metaTone = "emerald",
  icon,
  iconBg,
  href,
}: {
  label: string;
  value: string | number;
  meta: string;
  metaTone?: "emerald" | "rose" | "amber" | "cyan";
  icon: React.ReactNode;
  iconBg: string;
  href?: string;
}) {
  const toneCls = {
    emerald: "text-[#39E6FF]",
    rose: "text-[#FF6E8E]",
    amber: "text-[#fbbf24]",
    cyan: "text-[#39E6FF]",
  }[metaTone];

  const card = (
    <div className="flex items-center gap-3.5 rounded-xl border border-[#1b3563] bg-gradient-to-br from-[#0d1c36]/95 to-[#081224]/95 px-4 py-3.5 shadow-[0_6px_24px_-12px_rgba(14,116,230,0.4)] transition-colors hover:border-[#2f80ed]/70">
      <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${iconBg}`}>
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[11px] font-medium text-[#9fb3d1]">{label}</p>
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="font-mono text-2xl font-bold tracking-tight text-white tabular">{value}</span>
          <span className={`truncate font-mono text-[10px] font-semibold ${toneCls}`}>{meta}</span>
        </div>
      </div>
    </div>
  );

  if (href) return <Link href={href} className="block">{card}</Link>;
  return card;
}

export function SecurityOverviewGauge({
  score,
  postureLabel,
  exposureScore,
}: {
  score: number;
  postureLabel: string;
  exposureScore: number | null;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const color = clamped >= 80 ? "#22c55e" : clamped >= 60 ? "#f59e0b" : "#FF365F";
  const ratingText = clamped >= 85 ? "Excellent" : clamped >= 70 ? "Good" : clamped >= 50 ? "Elevated" : "Critical";
  const r = 56;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - clamped / 100);

  return (
    <div className="flex h-full flex-col items-center justify-center py-2">
      <div className="relative h-36 w-36">
        <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
          <circle cx="70" cy="70" r={r} fill="none" stroke="#132544" strokeWidth="10" />
          <circle
            cx="70"
            cy="70"
            r={r}
            fill="none"
            stroke={color}
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
            style={{ filter: `drop-shadow(0 0 8px ${color}66)`, transition: "stroke-dashoffset 0.5s ease" }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-2xl font-bold text-white tabular">{clamped.toFixed(1)}%</span>
          <span className="mt-0.5 text-[11px] font-medium" style={{ color }}>
            {ratingText}
          </span>
        </div>
      </div>
      <div className="mt-2 text-center font-mono text-[10px] text-[#8ea7ca]">
        <span className="uppercase tracking-wider">{postureLabel}</span>
        {exposureScore !== null && (
          <span className="mt-0.5 block text-[#7dd3fc]">Exposure {exposureScore.toFixed(1)}/100</span>
        )}
      </div>
    </div>
  );
}

export function ThreatTrendsAreaChart({
  data,
  windowLabel,
}: {
  data: Array<{ hour: string; events: number; detections: number }>;
  windowLabel: string;
}) {
  return (
    <div className="flex h-full flex-col rounded-xl border border-[#1b3563] bg-gradient-to-br from-[#0c1a33]/95 to-[#071122]/95 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">Threat Trends (Last {windowLabel})</h2>
        <div className="flex items-center gap-4 text-[11px] text-[#9fb3d1]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#FF365F]" /> Malicious
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#2f80ed]" /> Blocked / Telemetry
          </span>
        </div>
      </div>
      <div className="h-[195px] w-full flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 10, left: -22, bottom: 0 }}>
            <defs>
              <linearGradient id="maliciousGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#FF365F" stopOpacity={0.38} />
                <stop offset="95%" stopColor="#FF365F" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="blockedGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#2f80ed" stopOpacity={0.38} />
                <stop offset="95%" stopColor="#2f80ed" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="rgba(57, 230, 255,0.12)" />
            <XAxis dataKey="hour" tick={{ fill: "#8ea7ca", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fill: "#8ea7ca", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
            <Tooltip {...TOOLTIP_STYLE} />
            <Area type="monotone" dataKey="events" name="Blocked / Telemetry" stroke="#2f80ed" strokeWidth={2} fill="url(#blockedGrad)" />
            <Area type="monotone" dataKey="detections" name="Malicious" stroke="#FF365F" strokeWidth={2.2} fill="url(#maliciousGrad)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

const DIST_COLORS: Record<string, string> = {
  CRITICAL: "#FF365F",
  HIGH: "#f59e0b",
  MEDIUM: "#39E6FF",
  LOW: "#64748b",
};

export function IncidentDistributionDonut({
  distribution,
  totalActive,
}: {
  distribution: Record<string, number>;
  totalActive: number;
}) {
  const rows = (["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((k) => ({
    name: k,
    label: k[0] + k.slice(1).toLowerCase(),
    value: distribution[k] ?? 0,
    color: DIST_COLORS[k],
  }));
  const nonZero = rows.filter((r) => r.value > 0);
  const total = rows.reduce((a, r) => a + r.value, 0);
  const centerValue = totalActive > 0 ? totalActive : total;

  return (
    <div className="flex h-full flex-col rounded-xl border border-[#1b3563] bg-gradient-to-br from-[#0c1a33]/95 to-[#071122]/95 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-white">Incident Distribution</h2>
        <Link href="/incidents" className="font-mono text-[10px] text-[#39E6FF] hover:underline">
          View →
        </Link>
      </div>
      <div className="flex flex-1 items-center gap-4">
        <div className="relative h-[168px] w-[168px] shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={nonZero.length > 0 ? nonZero : [{ name: "NONE", label: "None", value: 1, color: "#132544" }]}
                dataKey="value"
                nameKey="label"
                innerRadius={52}
                outerRadius={70}
                paddingAngle={3}
                stroke="none"
              >
                {(nonZero.length > 0 ? nonZero : [{ color: "#132544" }]).map((entry, idx) => (
                  <Cell key={idx} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip {...TOOLTIP_STYLE} />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="font-mono text-2xl font-bold text-white tabular">{centerValue}</span>
            <span className="text-[10px] text-[#8ea7ca]">Total</span>
          </div>
        </div>

        <div className="flex-1 space-y-2.5 text-xs">
          {rows.map((r) => (
            <Link
              key={r.name}
              href={`/detection?severity=${r.name}`}
              className="flex items-center justify-between rounded-md px-1.5 py-0.5 transition-colors hover:bg-[#132544]/70"
            >
              <span className="inline-flex items-center gap-2 text-[#cbd5e1]">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: r.color }} />
                {r.label}
              </span>
              <span className="font-mono font-semibold text-white tabular">{r.value}</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
