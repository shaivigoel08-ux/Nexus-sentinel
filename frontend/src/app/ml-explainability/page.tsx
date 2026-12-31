"use client";

import { useMemo, useState } from "react";
import { PageCinematicStrip } from "@/cinematic/PageCinematicStrip";
import { AlertTriangle, Cpu, Info, Play, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { analystTokenHeader, apiPost, ApiError } from "@/services/api";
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
  UnauthorizedState,
  formatNumber,
} from "@/components/ui";
import type { Phase5MLStatus, PipelineProcessResult } from "@/types/sentinel";

const PRESETS = {
  normal: {
    traffic_bytes: 4200,
    connection_frequency: 12,
    failed_connections: 0,
    auth_failures: 0,
    cpu_utilization: 28,
    memory_utilization: 42,
    packet_loss_pct: 0.1,
    bytes_out_ratio: 0.35,
  },
  anomalous: {
    traffic_bytes: 980000,
    connection_frequency: 180,
    failed_connections: 42,
    auth_failures: 18,
    cpu_utilization: 94,
    memory_utilization: 89,
    packet_loss_pct: 12.5,
    bytes_out_ratio: 0.96,
  },
  incomplete: {
    traffic_bytes: 185000,
    cpu_utilization: 88,
  },
};

export default function MLExplainabilityPage() {
  const { analystToken, authRequired, setAuthModalOpen, refreshToken, pushToast } = useSentinel();
  const authHeaders = useMemo(() => analystTokenHeader(analystToken), [analystToken]);
  const canAccessProtected = Boolean(analystToken || !authRequired);

  const {
    data: mlStatus,
    loading,
    error,
    errorStatus,
    refetch,
  } = useApi<Phase5MLStatus>("threat-intel/ml/status", undefined, refreshToken, authHeaders);

  const [preset, setPreset] = useState<"normal" | "anomalous" | "incomplete">("anomalous");
  const [nodeType, setNodeType] = useState("endpoint");
  const [timestampUtc, setTimestampUtc] = useState("2026-02-02T03:00:00Z");
  const [obsIp, setObsIp] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PipelineProcessResult | null>(null);

  async function runEvaluation(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiPost<PipelineProcessResult>(
        "threat-intel/pipeline/process",
        {
          features: PRESETS[preset],
          node_type: nodeType || undefined,
          timestamp_utc: timestampUtc.trim() || undefined,
          destination_ip: obsIp.trim() || undefined,
        },
        authHeaders,
      );
      setResult(res);
      pushToast({
        tone: res.ml_assessment.is_fallback ? "warning" : "success",
        title: `ML Pipeline Evaluation Complete (${res.latency_ms} ms)`,
        detail: `${res.ml_assessment.model_name} · band=${res.ml_assessment.risk_band}`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "ML evaluation failed",
        detail: err instanceof ApiError ? err.detail : "Unexpected error",
      });
    } finally {
      setBusy(false);
    }
  }

  if (!canAccessProtected || errorStatus === 401 || errorStatus === 403 || errorStatus === 503) {
    return (
      <div>
        <PageHeader
          eyebrow="SECTOR 05 / ML EXPLAINABILITY CENTRE"
          title="ML Explainability & Provenance"
          description="Inspect active Phase 4/5 detector status, calibration provenance, conditioning fallbacks, and feature attribution."
        />
        <UnauthorizedState
          message={error ?? "ML status and pipeline endpoints require a valid X-Analyst-Token."}
          onAuthenticate={() => setAuthModalOpen(true)}
        />
      </div>
    );
  }

  const ml = result?.ml_assessment;
  const topFeatures = ml?.explanation?.top_features ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="SECTOR 05 / ML EXPLAINABILITY CENTRE"
        title="ML Explainability & Provenance"
        description="Transparent view of the Phase 4 conditioned detector, Platt probability calibration, empirical normal-score risk bands, and feature-level attribution."
        action={
          <button type="button" className="btn-ghost" onClick={refetch}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh Status
          </button>
        }
      />

      {loading && !mlStatus ? (
        <LoadingState label="Querying Phase 5 ML adapter status..." />
      ) : error ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : mlStatus ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="Active Detector"
              value={mlStatus.active_model}
              hint={`Detector v${mlStatus.detector_model_version} · Bundle ${mlStatus.adapter_bundle_version ?? "N/A"}`}
              tone={mlStatus.is_fallback ? "amber" : "cyan"}
              icon={<Cpu className="h-4 w-4" />}
            />
            <KpiCard
              label="Model Fallback"
              value={mlStatus.is_fallback ? "LEGACY FALLBACK" : "CANDIDATE ACTIVE"}
              hint={mlStatus.fallback_reason ?? "Phase 4 candidate initialized"}
              tone={mlStatus.is_fallback ? "rose" : "emerald"}
              icon={<ShieldAlert className="h-4 w-4" />}
            />
            <KpiCard
              label="Calibration"
              value={mlStatus.calibration_method ?? "Unavailable"}
              hint={
                mlStatus.training_dataset_id
                  ? `${mlStatus.training_dataset_id} (seed ${mlStatus.training_seed}) · split=${mlStatus.calibration_split}`
                  : "No candidate calibration in fallback"
              }
              tone="violet"
              icon={<Sparkles className="h-4 w-4" />}
            />
            <KpiCard
              label="Risk Band Reference"
              value={mlStatus.risk_band_reference_population ?? "Unavailable"}
              hint={
                mlStatus.risk_band_sample_count
                  ? `${mlStatus.risk_band_sample_count} calibration-normal samples`
                  : "Empirical percentiles unavailable"
              }
              tone="amber"
              icon={<Info className="h-4 w-4" />}
            />
          </div>

          <div className="rounded-lg border border-cyan-glow/25 bg-cyan-glow/5 p-4 text-xs text-ice/90">
            <p className="font-semibold text-cyan-glow">Epistemic & Risk Transparency Notice</p>
            <p className="mt-1 leading-relaxed text-muted">
              Anomaly scores measure statistical deviation in [0, 1]. Calibrated probabilities are conditional on the synthetic benchmark distribution (
              {mlStatus.training_dataset_id ?? "N/A"}), NOT real-world compromise probabilities. Empirical risk bands reflect percentiles of calibration-normal scores. Neither guarantees a real-world threat.
            </p>
          </div>
        </>
      ) : null}

      <Panel title="Interactive Observable Evaluation" subtitle="Run /api/v1/threat-intel/pipeline/process to inspect conditioning, calibration, and feature attribution">
        <form onSubmit={runEvaluation} className="grid grid-cols-1 gap-3 md:grid-cols-5">
          <div>
            <label className="label">Feature Preset</label>
            <select value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)} className="input text-xs">
              <option value="anomalous">Anomalous Telemetry</option>
              <option value="normal">Normal Baseline</option>
              <option value="incomplete">Incomplete (Missing Features)</option>
            </select>
          </div>
          <div>
            <label className="label">Node Type</label>
            <select value={nodeType} onChange={(e) => setNodeType(e.target.value)} className="input text-xs">
              <option value="endpoint">endpoint (supported)</option>
              <option value="server">server (supported)</option>
              <option value="database">database (supported)</option>
              <option value="gateway">gateway (supported)</option>
              <option value="quantum_router">quantum_router (unsupported → fallback)</option>
              <option value="">Omit node type (→ global fallback)</option>
            </select>
          </div>
          <div>
            <label className="label">UTC Timestamp</label>
            <input value={timestampUtc} onChange={(e) => setTimestampUtc(e.target.value)} placeholder="2026-02-02T03:00:00Z" className="input font-mono text-xs" />
          </div>
          <div>
            <label className="label">Optional Dest IP (IOC)</label>
            <input value={obsIp} onChange={(e) => setObsIp(e.target.value)} placeholder="198.51.100.250" className="input font-mono text-xs" />
          </div>
          <div className="flex items-end">
            <button type="submit" className="btn-primary w-full" disabled={busy}>
              <Play className="h-3.5 w-3.5" /> {busy ? "Evaluating..." : "Evaluate"}
            </button>
          </div>
        </form>
      </Panel>

      {ml ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <Panel title="Detection & Fallback Provenance" className="xl:col-span-1">
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted">Model Fallback</span>
                <Badge value={ml.is_fallback ? "HIGH" : "active"} label={ml.is_fallback ? "LEGACY FALLBACK" : "PHASE 4 CANDIDATE"} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Conditioning Fallback</span>
                <Badge
                  value={ml.conditioning_fallback_used ? "suspicious" : "active"}
                  label={ml.conditioning_fallback_used ? `GLOBAL FALLBACK (${ml.selected_profile_scope})` : `${ml.selected_profile_scope}:${ml.selected_profile_key}`}
                />
              </div>
              {ml.conditioning_fallback_reason && (
                <p className="rounded border border-amber-glow/30 bg-amber-glow/5 p-2 text-[11px] text-amber-glow">
                  {ml.conditioning_fallback_reason}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-void/50 p-3 font-mono text-[11px]">
                <div>
                  <span className="text-muted">ANOMALY SCORE</span>
                  <p className="text-ice">{formatNumber(ml.anomaly_score, 4)}</p>
                </div>
                <div>
                  <span className="text-muted">CALIBRATED PROB</span>
                  <p className="text-cyan-glow">
                    {ml.calibrated_probability !== null ? formatNumber(ml.calibrated_probability, 4) : "N/A (Fallback)"}
                  </p>
                </div>
                <div>
                  <span className="text-muted">RISK BAND</span>
                  <p className="mt-0.5">
                    <Badge value={ml.risk_band} />
                  </p>
                </div>
                <div>
                  <span className="text-muted">CONFIDENCE</span>
                  <p className="text-ice">{ml.confidence !== null ? formatNumber(ml.confidence, 4) : "N/A"}</p>
                </div>
                <div>
                  <span className="text-muted">REQ NODE TYPE</span>
                  <p className="text-ice">{ml.requested_node_type ?? "None"}</p>
                </div>
                <div>
                  <span className="text-muted">TEMPORAL REGIME</span>
                  <p className="text-ice">{ml.requested_temporal_regime ?? "None"}</p>
                </div>
              </div>

              {ml.feature_validation_fallback && (
                <div className="rounded-lg border border-amber-glow/40 bg-amber-glow/10 p-3 text-[11px] text-amber-glow">
                  <AlertTriangle className="mb-1 inline h-3.5 w-3.5" /> Missing/non-finite features substituted:{" "}
                  <span className="font-mono">{ml.missing_features.join(", ")}</span>
                </div>
              )}

              {ml.explanation?.non_causality_disclaimer && (
                <p className="text-[11px] leading-relaxed text-muted">{ml.explanation.non_causality_disclaimer}</p>
              )}
            </div>
          </Panel>

          <Panel
            title="Feature Attribution"
            subtitle={ml.explanation?.explanation_method ?? "Attribution breakdown"}
            className="xl:col-span-2"
          >
            {topFeatures.length === 0 ? (
              <EmptyState message="Feature-level attribution is unavailable for this evaluation mode." />
            ) : (
              <div className="space-y-4">
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topFeatures} layout="vertical" margin={{ left: 20, right: 20 }}>
                      <CartesianGrid stroke="#1d2c44" strokeDasharray="3 3" />
                      <XAxis type="number" stroke="#7d90a9" fontSize={10} />
                      <YAxis type="category" dataKey="feature" stroke="#e6f0ff" fontSize={10} width={135} />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#0e1625", border: "1px solid #1d2c44", fontSize: "11px" }}
                      />
                      <Bar dataKey="signed_contribution" name="Signed Contribution">
                        {topFeatures.map((entry, idx) => (
                          <Cell key={idx} fill={(entry.signed_contribution ?? 0) >= 0 ? "#FF6E8E" : "#39E6FF"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                      <tr>
                        <th className="py-2 pr-3">Feature</th>
                        <th className="py-2 pr-3">Value</th>
                        <th className="py-2 pr-3">Marginal Z</th>
                        <th className="py-2 pr-3">Cond. Residual</th>
                        <th className="py-2 pr-3">Signed Contrib.</th>
                        <th className="py-2">Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {topFeatures.map((f) => (
                        <tr key={f.feature}>
                          <td className="py-2 pr-3 font-mono text-ice">{f.feature}</td>
                          <td className="py-2 pr-3 font-mono text-muted">{formatNumber(f.value, 2)}</td>
                          <td className="py-2 pr-3 font-mono text-muted">{formatNumber(f.marginal_z, 2)}</td>
                          <td className="py-2 pr-3 font-mono text-muted">{formatNumber(f.conditional_residual, 2)}</td>
                          <td className="py-2 pr-3 font-mono text-cyan-glow">{formatNumber(f.signed_contribution, 3)}</td>
                          <td className="py-2 font-mono text-[11px] text-amber-glow">{f.role ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {ml.explanation?.limitations && ml.explanation.limitations.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-[11px] text-muted">
                    {ml.explanation.limitations.map((lim, i) => (
                      <li key={i}>{lim}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Panel>
        </div>
      ) : (
        <EmptyState message="Run an evaluation above to inspect ML score calibration, conditioning fallback, and feature attribution." />
      )}
      <div className="mt-4">
        <PageCinematicStrip
          title="Explainability FX"
          actions={[
            { kind: "experience", id: "core", label: "AI Intelligence Core" },
            { kind: "experience", id: "timeline", label: "Timeline Divergence" },
          ]}
        />
      </div>
    </div>
  );
}
