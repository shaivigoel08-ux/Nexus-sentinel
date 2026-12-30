"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DashboardOverview } from "@/types/sentinel";

const SEVERITY_COLORS: Record<string, string> = {
  CRITICAL: "#FF365F",
  HIGH: "#FF6E8E",
  MEDIUM: "#f59e0b",
  LOW: "#318BFF",
};

const TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: "#0b1018",
    border: "1px solid #1f2b3d",
    borderRadius: "4px",
    fontSize: "11px",
    fontFamily: "var(--font-mono)",
    color: "#e8eef7",
    padding: "6px 10px",
  },
  cursor: { fill: "rgba(57, 230, 255, 0.06)" },
};

export function ActivityTimelineChart({
  buckets,
  windowLabel,
}: {
  buckets: NonNullable<DashboardOverview["threat_activity"]>;
  windowLabel: string;
}) {
  const [seriesMode, setSeriesMode] = useState<"all" | "detections" | "events">("all");

  return (
    <div className="panel flex h-full flex-col">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Threat Trends</h2>
          <p className="mt-0.5 font-mono text-[10px] text-muted">
            Window {windowLabel} · actual SQLite buckets (hover for exact counts)
          </p>
        </div>
        <div className="flex items-center gap-1">
          {(["all", "detections", "events"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setSeriesMode(m)}
              className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase transition-colors ${
                seriesMode === m
                  ? "border-cyan-glow/55 bg-cyan-glow/10 text-cyan-glow"
                  : "border-border bg-void/50 text-muted hover:text-ice"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 p-3.5">
        {buckets.length === 0 ? (
          <div className="flex h-[220px] items-center justify-center font-mono text-[11px] text-muted">
            No bucketed telemetry available for this window.
          </div>
        ) : (
          <div className="h-[225px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={buckets} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="2 4" vertical={false} />
                <XAxis
                  dataKey="hour"
                  tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }}
                  axisLine={{ stroke: "#1f2b3d" }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip {...TOOLTIP_STYLE} />
                {(seriesMode === "all" || seriesMode === "events") && (
                  <Bar
                    dataKey="events"
                    name="Telemetry Events"
                    fill="#1e3a5f"
                    stroke="#39E6FF"
                    strokeWidth={0.6}
                    radius={[2, 2, 0, 0]}
                    maxBarSize={22}
                  />
                )}
                {(seriesMode === "all" || seriesMode === "detections") && (
                  <Line
                    type="monotone"
                    dataKey="detections"
                    name="Detections"
                    stroke="#FF365F"
                    strokeWidth={2}
                    dot={{ r: 2.5, fill: "#FF365F", strokeWidth: 0 }}
                    activeDot={{ r: 4, fill: "#FF365F" }}
                  />
                )}
                {seriesMode === "detections" && (
                  <Line
                    type="monotone"
                    dataKey="suppressed"
                    name="Suppressed Dupes"
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                    strokeDasharray="3 3"
                    dot={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-4 py-2 font-mono text-[10px] text-muted">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-[#39E6FF]/70" /> Telemetry Events
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 bg-rose-glow" /> Detections
          </span>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/telemetry" className="hover:text-cyan-glow">Telemetry →</Link>
          <Link href="/detection" className="hover:text-cyan-glow">Alerts →</Link>
        </div>
      </div>
    </div>
  );
}

export function SeverityDonut({
  distribution,
}: {
  distribution: Record<string, number>;
}) {
  const order = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
  const counts = order.map((severity) => Math.max(0, distribution[severity] ?? 0));
  const total = counts.reduce((sum, count) => sum + count, 0);
  let cursor = 0;
  const gradient = total
    ? `conic-gradient(${order
        .map((severity, index) => {
          const start = cursor;
          cursor += (counts[index] / total) * 360;
          return `${SEVERITY_COLORS[severity]} ${start}deg ${cursor}deg`;
        })
        .join(", ")})`
    : "conic-gradient(#1f2b3d 0deg 360deg)";

  return (
    <div className="flex w-full items-center justify-center gap-4">
      <div
        role="img"
        aria-label={`Detection severity distribution: ${order.map((severity, index) => `${severity} ${counts[index]}`).join(", ")}`}
        className="flex h-28 w-28 shrink-0 items-center justify-center rounded-full p-2"
        style={{ background: gradient }}
      >
        <div className="flex h-full w-full flex-col items-center justify-center rounded-full border border-border/70 bg-panel">
          <span className="font-mono text-xl font-bold tabular text-ice">{total}</span>
          <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-muted">detections</span>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        {order.map((severity, index) => (
          <Link
            key={severity}
            href={`/detection?severity=${severity}`}
            className="flex items-center justify-between gap-2 rounded px-1.5 py-1 font-mono text-[9px] transition-colors hover:bg-elevated/60"
          >
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: SEVERITY_COLORS[severity] }} />
              <span className="text-muted">{severity}</span>
            </span>
            <span className="tabular text-ice">{counts[index]}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function SeverityBreakdownBars({
  distribution,
}: {
  distribution: Record<string, number>;
}) {
  const order = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
  const total = order.reduce((acc, s) => acc + (distribution[s] ?? 0), 0);

  return (
    <div className="space-y-2">
      {order.map((sev) => {
        const count = distribution[sev] ?? 0;
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        return (
          <Link
            key={sev}
            href={`/detection?severity=${sev}`}
            className="group block rounded border border-transparent px-1.5 py-1 transition-colors hover:border-border hover:bg-elevated/50"
          >
            <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
              <span className="font-semibold" style={{ color: SEVERITY_COLORS[sev] }}>
                {sev}
              </span>
              <span className="tabular text-ice/85">
                {count} <span className="text-muted">({pct}%)</span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-sm bg-void">
              <div
                className="h-full transition-all duration-300"
                style={{ width: `${pct}%`, backgroundColor: SEVERITY_COLORS[sev] }}
              />
            </div>
          </Link>
        );
      })}
    </div>
  );
}

export function ZoneExposurePanel({
  zones,
}: {
  zones: NonNullable<DashboardOverview["zone_exposure"]>;
}) {
  return (
    <div className="space-y-2">
      {zones.length === 0 ? (
        <p className="py-6 text-center font-mono text-[11px] text-muted">No zone exposure data loaded.</p>
      ) : (
        zones.map((z) => {
          const barColor =
            z.compromised > 0 || z.avg_risk >= 45
              ? "#FF365F"
              : z.suspicious > 0 || z.avg_risk >= 25
                ? "#f59e0b"
                : "#318BFF";
          return (
            <Link
              key={z.zone}
              href={`/network?zone=${encodeURIComponent(z.zone)}`}
              className="block rounded border border-border/60 bg-void/40 px-3 py-2 transition-colors hover:border-slate-500/70 hover:bg-elevated/40"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                <span className="uppercase font-semibold text-ice">{z.zone}</span>
                <span className="tabular text-muted">
                  risk <strong style={{ color: barColor }}>{z.avg_risk.toFixed(1)}</strong> · {z.total_assets} assets
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-sm bg-elevated">
                <div
                  className="h-full transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(4, z.avg_risk))}%`, backgroundColor: barColor }}
                />
              </div>
              <div className="mt-1 flex flex-wrap gap-3 font-mono text-[9px] text-muted tabular">
                <span className="text-emerald-glow">{z.healthy} healthy</span>
                {z.compromised > 0 && <span className="text-rose-glow">{z.compromised} compromised</span>}
                {z.suspicious > 0 && <span className="text-amber-glow">{z.suspicious} suspicious</span>}
                {z.isolated > 0 && <span className="text-slate-300">{z.isolated} contained</span>}
                {z.open_incidents > 0 && <span className="ml-auto text-rose-glow">{z.open_incidents} open inc</span>}
              </div>
            </Link>
          );
        })
      )}
    </div>
  );
}
