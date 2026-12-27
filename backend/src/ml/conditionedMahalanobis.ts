import type { NodeType, TelemetryFeatures } from "../types.js";
import { SeededRng, clamp, roundTo } from "../utils/security.js";
import {
  FEATURE_LABELS,
  FEATURE_NAMES,
  coerceAndValidateFeatures,
  featuresToVector,
  generateEventFeatures,
} from "./featureSchema.js";

const SUPPORTED_NODE_TYPES: readonly NodeType[] = [
  "gateway",
  "cloud",
  "server",
  "database",
  "endpoint",
];

interface ProfileModel {
  mean: number[];
  precision: number[][];
  std: number[];
  q90Dist: number;
  q99Dist: number;
}

function invertMatrix(matrix: number[][]): number[][] {
  const n = matrix.length;
  const aug = matrix.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let best = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r += 1) {
      const val = Math.abs(aug[r][col]);
      if (val > best) {
        best = val;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const pivot = Math.abs(aug[col][col]) < 1e-10 ? 1e-10 : aug[col][col];
    for (let j = 0; j < 2 * n; j += 1) aug[col][j] /= pivot;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let j = 0; j < 2 * n; j += 1) {
        aug[r][j] -= factor * aug[col][j];
      }
    }
  }
  return aug.map((row) => row.slice(n));
}

function fitProfile(rows: number[][]): ProfileModel {
  const d = FEATURE_NAMES.length;
  const n = rows.length;
  const mean = Array(d).fill(0);
  for (const r of rows) {
    for (let j = 0; j < d; j += 1) mean[j] += r[j];
  }
  for (let j = 0; j < d; j += 1) mean[j] /= n;

  const std = Array(d).fill(1);
  for (const r of rows) {
    for (let j = 0; j < d; j += 1) {
      const diff = r[j] - mean[j];
      std[j] += diff * diff;
    }
  }
  for (let j = 0; j < d; j += 1) std[j] = Math.max(1e-4, Math.sqrt(std[j] / n));

  // Standardized correlation-aware covariance matrix with ridge regularization
  const zRows = rows.map((r) => r.map((v, j) => (v - mean[j]) / std[j]));
  const cov: number[][] = Array.from({ length: d }, () => Array(d).fill(0));
  for (const zr of zRows) {
    for (let i = 0; i < d; i += 1) {
      for (let j = 0; j < d; j += 1) cov[i][j] += zr[i] * zr[j];
    }
  }
  for (let i = 0; i < d; i += 1) {
    for (let j = 0; j < d; j += 1) {
      cov[i][j] /= n;
      if (i === j) cov[i][j] += 0.08;
    }
  }
  const precision = invertMatrix(cov);
  const dists = zRows
    .map((zr) => {
      let q = 0;
      for (let i = 0; i < d; i += 1) {
        for (let j = 0; j < d; j += 1) q += zr[i] * precision[i][j] * zr[j];
      }
      return Math.sqrt(Math.max(0, q));
    })
    .sort((a, b) => a - b);

  return {
    mean,
    precision,
    std,
    q90Dist: dists[Math.floor(0.9 * dists.length)] ?? 3.6,
    q99Dist: dists[Math.floor(0.99 * dists.length)] ?? 4.8,
  };
}

export interface Phase5MLResult {
  model_name: string;
  model_version: string;
  detector_model_version: string;
  adapter_bundle_version: string;
  training_dataset_id: string;
  training_seed: number;
  is_fallback: boolean;
  fallback_reason: string | null;
  conditioning_fallback_used: boolean;
  conditioning_fallback_reason: string | null;
  requested_node_type: string | null;
  requested_temporal_regime: string | null;
  selected_profile_scope: string;
  selected_profile_key: string;
  anomaly_score: number;
  threshold: number;
  is_anomaly: boolean;
  confidence: number;
  calibrated_probability: number;
  calibration_method: string;
  calibration_split: string;
  probability_epistemic_note: string;
  risk_band: "NORMAL" | "LOW_WATCH" | "ELEVATED" | "HIGH" | "CRITICAL";
  risk_band_reference_population: string;
  risk_band_sample_count: number;
  risk_band_details: Record<string, unknown>;
  node_type_used: string;
  temporal_regime: string | null;
  conditioning_context: Record<string, unknown>;
  missing_features: string[];
  feature_validation_fallback: boolean;
  explanation: {
    model_name: string;
    model_version: string;
    baseline_profile: string;
    explanation_method: string;
    signed_contributions: Record<string, number>;
    marginal_z_scores: Record<string, number>;
    conditional_residuals: Record<string, number>;
    direct_anomaly_drivers: string[];
    correlated_comovers: string[];
    top_features: Array<{
      feature: string;
      label: string;
      value: number;
      marginal_z: number;
      signed_contribution: number;
      conditional_residual: number;
      role: string;
    }>;
    non_causality_disclaimer: string;
    limitations: string[];
  };
}

export class Phase5MLAdapter {
  readonly modelName = "NodeTypeConditioned-Mahalanobis";
  readonly modelVersion = "2.0.0-ts";
  readonly threshold = 0.55;
  readonly seed = 4600;
  private profiles = new Map<string, ProfileModel>();
  private normalCalScores: number[] = [];
  private plattA = -6.2;
  private plattB = 3.4;

  constructor() {
    const rng = new SeededRng(this.seed);
    const allNormalRows: number[][] = [];
    for (const nt of SUPPORTED_NODE_TYPES) {
      const rows: number[][] = [];
      for (let i = 0; i < 240; i += 1) {
        const row = featuresToVector(generateEventFeatures("normal", nt, rng, 1.0));
        rows.push(row);
        allNormalRows.push(row);
      }
      this.profiles.set(nt, fitProfile(rows));
    }
    this.profiles.set("global", fitProfile(allNormalRows));

    // Fit empirical calibration percentiles + Platt slope on calibration split
    const calPairs: Array<{ rawScore: number; label: number }> = [];
    const scenarios = [
      "credential_storm",
      "exfiltration_surge",
      "resource_hijack",
      "network_flood",
      "packet_loss_anomaly",
    ];
    for (let i = 0; i < 250; i += 1) {
      const nt = SUPPORTED_NODE_TYPES[i % SUPPORTED_NODE_TYPES.length];
      const f = generateEventFeatures("normal", nt, rng, 1.0);
      const rawScore = this.computeNormalizedDistance(featuresToVector(f), this.profiles.get(nt)!);
      this.normalCalScores.push(rawScore);
      calPairs.push({ rawScore, label: 0 });
    }
    for (let i = 0; i < 120; i += 1) {
      const nt = SUPPORTED_NODE_TYPES[i % SUPPORTED_NODE_TYPES.length];
      const sc = scenarios[i % scenarios.length];
      const f = generateEventFeatures(sc, nt, rng, 1.7);
      const rawScore = this.computeNormalizedDistance(featuresToVector(f), this.profiles.get(nt)!);
      calPairs.push({ rawScore, label: 1 });
    }
    this.normalCalScores.sort((a, b) => a - b);

    // Optimize Platt sigmoid p = 1 / (1 + exp(A * score + B)) via batch gradient descent
    let a = -6.0;
    let b = 3.2;
    const lr = 0.25;
    for (let iter = 0; iter < 180; iter += 1) {
      let gradA = 0;
      let gradB = 0;
      for (const item of calPairs) {
        const pred = 1 / (1 + Math.exp(a * item.rawScore + b));
        const err = pred - item.label;
        gradA += err * item.rawScore;
        gradB += err;
      }
      a -= (lr * gradA) / calPairs.length;
      b -= (lr * gradB) / calPairs.length;
    }
    this.plattA = roundTo(a, 4);
    this.plattB = roundTo(b, 4);
  }

  private computeNormalizedDistance(vec: number[], profile: ProfileModel): number {
    const z = vec.map((v, j) => (v - profile.mean[j]) / profile.std[j]);
    let quad = 0;
    for (let i = 0; i < z.length; i += 1) {
      for (let j = 0; j < z.length; j += 1) quad += z[i] * profile.precision[i][j] * z[j];
    }
    const dist = Math.sqrt(Math.max(0, quad));
    // Map dist smoothly to [0, 1], with 0.55 near Q99 normal boundary
    return roundTo(1 - Math.exp(-Math.pow(dist / (profile.q99Dist * 0.92), 1.65)), 4);
  }

  evaluateObservable(
    rawInput: Partial<Record<keyof TelemetryFeatures, unknown>> | undefined,
    opts?: { nodeType?: string | null; temporalRegime?: string | null },
  ): Phase5MLResult {
    const requestedType = opts?.nodeType?.trim() || null;
    const isKnown = requestedType !== null && SUPPORTED_NODE_TYPES.includes(requestedType as NodeType);
    const fallbackUsed = !isKnown;
    const selectedKey = isKnown ? requestedType! : "global";
    const profile = this.profiles.get(selectedKey) ?? this.profiles.get("global")!;

    const { features, missingFeatures, validationFallback } = coerceAndValidateFeatures(
      rawInput ?? {},
      selectedKey,
    );
    const vec = featuresToVector(features);
    const z = vec.map((v, j) => (v - profile.mean[j]) / profile.std[j]);
    const anomalyScore = this.computeNormalizedDistance(vec, profile);
    const isAnomaly = anomalyScore >= this.threshold;
    const confidence = roundTo(clamp(0.52 + Math.abs(anomalyScore - this.threshold) * 1.15, 0.52, 0.995), 4);
    const calProb = roundTo(clamp(1 / (1 + Math.exp(this.plattA * anomalyScore + this.plattB)), 0.001, 0.999), 4);

    // Empirical risk band relative to calibration normal reference distribution
    const q95 = this.normalCalScores[Math.floor(0.95 * this.normalCalScores.length)] ?? 0.42;
    const q99 = this.normalCalScores[Math.floor(0.99 * this.normalCalScores.length)] ?? 0.55;
    let riskBand: Phase5MLResult["risk_band"] = "NORMAL";
    if (anomalyScore >= 0.88 || calProb >= 0.9) riskBand = "CRITICAL";
    else if (anomalyScore >= 0.72 || calProb >= 0.7) riskBand = "HIGH";
    else if (anomalyScore >= q99 || isAnomaly) riskBand = "ELEVATED";
    else if (anomalyScore >= q95) riskBand = "LOW_WATCH";

    // Conditional residuals and signed contributions via precision matrix rows
    const signedContributions: Record<string, number> = {};
    const marginalZ: Record<string, number> = {};
    const condResiduals: Record<string, number> = {};
    const topItems: Phase5MLResult["explanation"]["top_features"] = [];
    const directDrivers: string[] = [];
    const comovers: string[] = [];

    for (let i = 0; i < FEATURE_NAMES.length; i += 1) {
      const name = FEATURE_NAMES[i];
      let pDotZ = 0;
      for (let j = 0; j < FEATURE_NAMES.length; j += 1) {
        pDotZ += profile.precision[i][j] * z[j];
      }
      const pDiag = Math.max(1e-6, profile.precision[i][i]);
      const condRes = pDotZ / Math.sqrt(pDiag);
      const signed = z[i] * pDotZ;

      marginalZ[name] = roundTo(z[i], 3);
      condResiduals[name] = roundTo(condRes, 3);
      signedContributions[name] = roundTo(signed, 3);

      const isDirect = Math.abs(condRes) >= 2.0 && Math.abs(condRes) >= Math.abs(z[i]) * 0.65;
      const role = isDirect ? "direct_driver" : Math.abs(z[i]) >= 1.5 ? "correlated_comover" : "baseline";
      if (role === "direct_driver") directDrivers.push(name);
      else if (role === "correlated_comover") comovers.push(name);

      topItems.push({
        feature: name,
        label: FEATURE_LABELS[name],
        value: roundTo(vec[i], name === "bytes_out_ratio" ? 4 : 2),
        marginal_z: marginalZ[name],
        signed_contribution: signedContributions[name],
        conditional_residual: condResiduals[name],
        role,
      });
    }
    topItems.sort((a, b) => Math.abs(b.signed_contribution) - Math.abs(a.signed_contribution));

    const limitations = [
      "Trained exclusively on deterministic synthetic baselines; not calibrated on enterprise packet captures.",
    ];
    if (validationFallback) {
      limitations.push(`Substituted baseline defaults for missing/non-finite features: ${missingFeatures.join(", ")}.`);
    }
    if (fallbackUsed) {
      limitations.push(
        requestedType
          ? `Node type '${requestedType}' outside conditioned training set; global fallback applied.`
          : "No node_type provided; evaluated against global conditioned profile.",
      );
    }

    return {
      model_name: this.modelName,
      model_version: this.modelVersion,
      detector_model_version: this.modelVersion,
      adapter_bundle_version: "2.0-ts-seed4600",
      training_dataset_id: "DS-TS-SYNTH-4600",
      training_seed: this.seed,
      is_fallback: false,
      fallback_reason: null,
      conditioning_fallback_used: fallbackUsed,
      conditioning_fallback_reason: fallbackUsed
        ? requestedType
          ? `Unsupported node_type '${requestedType}'; fell back to global profile.`
          : "Missing node_type; used global profile."
        : null,
      requested_node_type: requestedType,
      requested_temporal_regime: opts?.temporalRegime ?? null,
      selected_profile_scope: fallbackUsed ? "global" : "node_type",
      selected_profile_key: selectedKey,
      anomaly_score: anomalyScore,
      threshold: this.threshold,
      is_anomaly: isAnomaly,
      confidence,
      calibrated_probability: calProb,
      calibration_method: "platt",
      calibration_split: "calibration",
      probability_epistemic_note:
        "Platt probability reflects likelihood of synthetic anomaly family under simulated baselines, not real-world breach certainty.",
      risk_band: riskBand,
      risk_band_reference_population: "calibration_normal",
      risk_band_sample_count: this.normalCalScores.length,
      risk_band_details: { q95: roundTo(q95, 4), q99: roundTo(q99, 4) },
      node_type_used: selectedKey,
      temporal_regime: opts?.temporalRegime ?? null,
      conditioning_context: { node_type: selectedKey, temporal_regime: opts?.temporalRegime ?? null },
      missing_features: missingFeatures,
      feature_validation_fallback: validationFallback,
      explanation: {
        model_name: this.modelName,
        model_version: this.modelVersion,
        baseline_profile: `${selectedKey}_mahalanobis_v2`,
        explanation_method: "precision_weighted_and_conditional_residual",
        signed_contributions: signedContributions,
        marginal_z_scores: marginalZ,
        conditional_residuals: condResiduals,
        direct_anomaly_drivers: directDrivers,
        correlated_comovers: comovers,
        top_features: topItems.slice(0, 6),
        non_causality_disclaimer:
          "Statistical associations & precision residuals do not prove causal attack root cause.",
        limitations,
      },
    };
  }

  status() {
    return {
      active_model: this.modelName,
      model_version: this.modelVersion,
      detector_model_version: this.modelVersion,
      adapter_bundle_version: "2.0-ts-seed4600",
      training_dataset_id: "DS-TS-SYNTH-4600",
      training_seed: this.seed,
      is_fallback: false,
      fallback_reason: null,
      calibration_method: "platt",
      calibration_split: "calibration",
      risk_band_mapper: "empirical_normal_percentiles",
      risk_band_reference_population: "calibration_normal",
      risk_band_sample_count: this.normalCalScores.length,
      explainer: "MahalanobisExplainer-TS",
      supported_node_types: [...SUPPORTED_NODE_TYPES],
      seed: this.seed,
    };
  }
}

let _p5Adapter: Phase5MLAdapter | null = null;
export function getPhase5MLAdapter(): Phase5MLAdapter {
  if (!_p5Adapter) {
    _p5Adapter = new Phase5MLAdapter();
  }
  return _p5Adapter;
}
