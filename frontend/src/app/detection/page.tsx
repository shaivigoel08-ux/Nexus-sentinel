"use client";

import { useState } from "react";
import Link from "next/link";
import { Cpu, ShieldAlert, Sparkles } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { useSentinel } from "@/contexts/SentinelContext";
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  PageHeader,
  Panel,
  formatNumber,
  formatTime,
} from "@/components/ui";
import type { Paginated, ThreatDetection } from "@/types/sentinel";

interface DetectionStats {
  total_detections: number;
  severity_distribution: Record<string, number>;
  mean_anomaly_score: number;
  model: Record<string, unknown>;
  synthetic_only: boolean;
}

export default function DetectionPage() {
  const { refreshToken } = useSentinel();
  const [severity, setSeverity] = useState("");
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<ThreatDetection | null>(null);
  const { data: stats } = useApi<DetectionStats>("detection/stats", undefined, refreshToken);
  const {
    data: threats,
    loading,
    error,
    refetch,
  } = useApi<Paginated<ThreatDetection>>(
    "detection/threats",
    { severity: severity || undefined, category: category || undefined, page_size: 50 },
    refreshToken,
  );

  const categories = Array.from(new Set((threats?.items ?? []).map((t) => t.threat_category))).sort();

  return (
    <div>
      <PageHeader
        eyebrow="SECTOR 04 / ML DETECTION ENGINE"
        title="Threat Detection"
        description="Isolation Forest anomaly scoring, deterministic threat classification, and feature attribution. Confidence reflects threshold margin and is not a calibrated probability."
      />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Detections" value={formatNumber(stats?.total_detections)} tone="rose" icon={<ShieldAlert className="h-4 w-4" />} />
        <KpiCard label="Mean Anomaly Score" value={formatNumber(stats?.mean_anomaly_score, 3)} tone="amber" />
        <KpiCard label="Critical" value={stats?.severity_distribution?.CRITICAL ?? 0} tone="rose" />
        <KpiCard label="Model Version" value={String(stats?.model?.model_version ?? "—")} tone="cyan" icon={<Cpu className="h-4 w-4" />} />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Panel
          title="Detection Ledger"
          subtitle="Confirmed ML anomalies above threshold"
          className="xl:col-span-2"
          bodyClassName="p-0"
          action={
            <div className="flex gap-2">
              <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="input w-32 text-[11px]">
                <option value="">All severities</option>
                {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="input w-40 text-[11px]">
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          }
        >
          {loading && !threats ? (
            <LoadingState />
          ) : error ? (
            <ErrorState message={error} onRetry={refetch} />
          ) : !threats || threats.items.length === 0 ? (
            <EmptyState message="No detections match the current filters." />
          ) : (
            <div className="max-h-[640px] overflow-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Detected</th>
                    <th>Node</th>
                    <th>Category</th>
                    <th>Score</th>
                    <th>Severity</th>
                    <th>Confidence</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {threats.items.map((t) => (
                    <tr
                      key={t.id}
                      onClick={() => setSelected(t)}
                      className={`cursor-pointer ${selected?.id === t.id ? "bg-cyan-glow/10" : ""}`}
                    >
                      <td className="font-mono text-[10px] text-muted">{formatTime(t.detected_at)}</td>
                      <td className="font-mono text-cyan-glow/90">{t.node_code}</td>
                      <td className="text-[11px]">{t.threat_category.replaceAll("_", " ")}</td>
                      <td className="font-mono text-amber-glow">{formatNumber(t.anomaly_score, 3)}</td>
                      <td><Badge value={t.severity} /></td>
                      <td className="font-mono">{formatNumber(t.confidence, 3)}</td>
                      <td>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(t);
                          }}
                          className="text-[11px] text-cyan-glow hover:underline"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="space-y-5">
          <Panel title="Detection Explanation" subtitle="Feature attribution and classification rationale">
            {selected ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-sm font-semibold text-ice">{selected.detection_uid}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{selected.node_name} · {selected.node_code}</p>
                  </div>
                  <Badge value={selected.severity} />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted">Anomaly Score</p>
                    <p className="mt-1 font-mono text-lg text-amber-glow">{formatNumber(selected.anomaly_score, 3)}</p>
                    <p className="text-[9px] text-muted">threshold {selected.threshold}</p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-void/50 p-2.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted">Confidence</p>
                    <p className="mt-1 font-mono text-lg text-cyan-glow">{formatNumber(selected.confidence, 3)}</p>
                    <p className="text-[9px] text-muted">margin-based</p>
                  </div>
                </div>

                <div>
                  <p className="label">Classification</p>
                  <p className="text-xs font-medium text-ice capitalize">{selected.threat_category.replaceAll("_", " ")}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted">{selected.classification_reason}</p>
                </div>

                <div>
                  <p className="label">Analyst Explanation</p>
                  <p className="rounded-lg border border-border/60 bg-void/40 p-3 text-[11px] leading-relaxed text-ice/85">
                    {selected.explanation}
                  </p>
                </div>

                <div>
                  <p className="label">Top Feature Contributions</p>
                  <div className="space-y-2">
                    {(selected.feature_contributions?.top_features ?? []).map((f) => {
                      const magnitude = f.abs_z_score ?? Math.abs(f.contribution ?? 0);
                      return (
                        <div key={f.feature}>
                          <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                            <span className="text-ice/80">{f.label ?? f.feature.replaceAll("_", " ")}</span>
                            <span className="shrink-0 text-amber-glow">
                              |z| {formatNumber(magnitude, 2)} · {formatNumber(f.value, 1)}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-elevated">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-cyan-glow to-amber-glow"
                              style={{ width: `${Math.min(100, (magnitude / 6) * 100)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <p className="text-[10px] leading-relaxed text-muted">{selected.confidence_definition}</p>

                {selected.incident_id !== null && (
                  <Link href={`/intelligence?incident=${selected.incident_id}`} className="btn-primary w-full">
                    <Sparkles className="h-3.5 w-3.5" /> Open AI Assessment
                  </Link>
                )}
              </div>
            ) : (
              <EmptyState message="Select a detection to inspect anomaly features and explanations." />
            )}
          </Panel>

          <Panel title="Model Metadata" subtitle="Persisted scikit-learn artifact">
            {stats?.model ? (
              <dl className="space-y-2 text-[11px]">
                {Object.entries(stats.model).map(([key, value]) => (
                  <div key={key} className="flex items-center justify-between gap-2 border-b border-border/40 pb-1.5">
                    <dt className="font-mono text-muted">{key}</dt>
                    <dd className="truncate font-mono text-ice/90">
                      {typeof value === "object" ? JSON.stringify(value) : String(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <LoadingState />
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
