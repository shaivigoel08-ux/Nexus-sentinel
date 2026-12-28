"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { GitCompareArrows } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui";
import type { AnalyticsOverview, ComparisonReport } from "@/types/sentinel";

const TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: "#0b1018",
    border: "1px solid #1f2b3d",
    borderRadius: "4px",
    fontSize: "11px",
    fontFamily: "var(--font-mono)",
    color: "#e8eef7",
  },
};

export function ComparisonPanel({
  runs,
  refreshToken,
}: {
  runs: NonNullable<AnalyticsOverview["simulation_runs"]>;
  refreshToken: number;
}) {
  const [mode, setMode] = useState<"periods" | "runs">("periods");
  const [periodHours, setPeriodHours] = useState<number>(24);
  const [runA, setRunA] = useState<string>(runs[0] ? String(runs[0].id) : "");
  const [runB, setRunB] = useState<string>(runs[1] ? String(runs[1].id) : runs[0] ? String(runs[0].id) : "");

  const { data, loading, error, refetch } = useApi<ComparisonReport>(
    "analytics/compare",
    mode === "runs"
      ? { mode: "runs", run_a: runA || undefined, run_b: runB || undefined }
      : { mode: "periods", hours: periodHours },
    refreshToken,
  );

  const labelA = mode === "runs" ? String(data?.run_a?.session_uid ?? "Run A") : `Current (${periodHours}h)`;
  const labelB = mode === "runs" ? String(data?.run_b?.session_uid ?? "Run B") : `Prior (${periodHours}h)`;

  const chartData = (data?.metrics ?? [])
    .filter((m) => typeof m.label_a === "number" && typeof m.label_b === "number")
    .map((m) => ({
      name: m.metric,
      A: Number(m.label_a),
      B: Number(m.label_b),
    }));

  return (
    <div className="space-y-4">
      <div className="panel">
        <div className="panel-header">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-3.5 w-3.5 text-cyan-glow" />
            <h2 className="panel-title">Historical Period &amp; Simulation Run Comparison</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded border border-border bg-void/70 p-0.5">
              {(["periods", "runs"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`rounded-sm px-2.5 py-1 font-mono text-[10px] uppercase ${
                    mode === m ? "bg-cyan-glow/15 text-cyan-glow" : "text-muted hover:text-ice"
                  }`}
                >
                  {m === "periods" ? "Historical Periods" : "Simulation Runs"}
                </button>
              ))}
            </div>

            {mode === "periods" ? (
              <select
                value={periodHours}
                onChange={(e) => setPeriodHours(Number(e.target.value))}
                className="input w-auto py-1 text-[11px]"
                aria-label="Comparison period window"
              >
                <option value={1}>1h vs prior 1h</option>
                <option value={6}>6h vs prior 6h</option>
                <option value={24}>24h vs prior 24h</option>
                <option value={168}>7d vs prior 7d</option>
              </select>
            ) : (
              <div className="flex items-center gap-1.5">
                <select value={runA} onChange={(e) => setRunA(e.target.value)} className="input w-44 py-1 font-mono text-[11px]" aria-label="Simulation Run A">
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.session_uid} ({r.scenario})
                    </option>
                  ))}
                </select>
                <span className="font-mono text-[10px] text-muted">vs</span>
                <select value={runB} onChange={(e) => setRunB(e.target.value)} className="input w-44 py-1 font-mono text-[11px]" aria-label="Simulation Run B">
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.session_uid} ({r.scenario})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        <div className="p-4">
          {loading && !data ? (
            <LoadingState label="Computing side-by-side comparison..." />
          ) : error ? (
            <ErrorState message={error} onRetry={refetch} />
          ) : !data ? (
            <EmptyState message="No comparison data available." />
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <div className="overflow-x-auto xl:col-span-6">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Metric</th>
                      <th>{labelA}</th>
                      <th>{labelB}</th>
                      <th>Delta</th>
                      {mode === "periods" && <th>% Change</th>}
                    </tr>
                  </thead>
                  <tbody className="font-mono text-[11px] tabular">
                    {data.metrics.map((row) => (
                      <tr key={row.metric}>
                        <td className="font-sans text-ice">{row.metric}</td>
                        <td className="text-cyan-glow">{row.label_a}</td>
                        <td className="text-muted">{row.label_b}</td>
                        <td className={row.delta === null ? "text-muted" : row.delta > 0 ? "text-amber-glow" : row.delta < 0 ? "text-emerald-glow" : "text-muted"}>
                          {row.delta === null ? "—" : row.delta > 0 ? `+${row.delta}` : row.delta}
                        </td>
                        {mode === "periods" && (
                          <td className="text-muted">
                            {row.pct_change === null || row.pct_change === undefined ? "—" : `${row.pct_change > 0 ? "+" : ""}${row.pct_change}%`}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="h-[250px] xl:col-span-6">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="2 4" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: "#8093ad", fontSize: 9, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} interval={0} angle={-12} textAnchor="end" />
                    <YAxis tick={{ fill: "#8093ad", fontSize: 10, fontFamily: "var(--font-mono)" }} axisLine={false} tickLine={false} />
                    <Tooltip {...TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Bar dataKey="A" name={labelA} fill="#38bdf8" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="B" name={labelB} fill="#475569" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
