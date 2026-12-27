import type { Severity, TelemetryFeatures } from "../types.js";
import { SeededRng, clamp, roundTo } from "../utils/security.js";
import {
  FEATURE_LABELS,
  FEATURE_NAMES,
  NODE_TYPE_BASELINES,
  featuresToVector,
  generateEventFeatures,
} from "./featureSchema.js";

export interface FeatureContributionItem {
  feature: string;
  label: string;
  value: number;
  z_score: number;
  abs_z_score: number;
  contribution: number;
  direction: "high" | "low";
}

export interface DetectionResult {
  anomaly_score: number;
  is_anomaly: boolean;
  confidence: number;
  threshold: number;
  model_name: string;
  model_version: string;
  anomaly_score_definition: string;
  confidence_definition: string;
  feature_contributions: {
    top_features: FeatureContributionItem[];
  } & Record<string, unknown>;
}

export interface ClassificationResult {
  threat_category: string;
  severity: Severity;
  explanation: string;
  classification_reason: string;
}

interface IsoNode {
  splitAttr: number;
  splitValue: number;
  left: IsoNode | null;
  right: IsoNode | null;
  size: number;
}

function harmonicC(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n;
}

function buildIsoTree(samples: number[][], depth: number, maxDepth: number, rng: SeededRng): IsoNode {
  if (depth >= maxDepth || samples.length <= 1) {
    return { splitAttr: -1, splitValue: 0, left: null, right: null, size: samples.length };
  }
  const dims = FEATURE_NAMES.length;
  const startAttr = rng.int(0, dims);
  for (let attempt = 0; attempt < dims; attempt += 1) {
    const attr = (startAttr + attempt) % dims;
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const row of samples) {
      if (row[attr] < minVal) minVal = row[attr];
      if (row[attr] > maxVal) maxVal = row[attr];
    }
    if (maxVal > minVal) {
      const splitValue = rng.uniform(minVal, maxVal);
      const leftRows: number[][] = [];
      const rightRows: number[][] = [];
      for (const row of samples) {
        if (row[attr] < splitValue) leftRows.push(row);
        else rightRows.push(row);
      }
      return {
        splitAttr: attr,
        splitValue,
        left: buildIsoTree(leftRows, depth + 1, maxDepth, rng),
        right: buildIsoTree(rightRows, depth + 1, maxDepth, rng),
        size: samples.length,
      };
    }
  }
  return { splitAttr: -1, splitValue: 0, left: null, right: null, size: samples.length };
}

function pathLength(node: IsoNode, x: number[], depth: number): number {
  if (node.left === null || node.right === null || node.splitAttr < 0) {
    return depth + harmonicC(node.size);
  }
  if (x[node.splitAttr] < node.splitValue) {
    return pathLength(node.left, x, depth + 1);
  }
  return pathLength(node.right, x, depth + 1);
}

/**
 * Pure TypeScript Isolation Forest + standardized feature-driver baseline detector.
 * Deterministic training on seeded synthetic normal vectors across all 5 node types.
 */
export class IsolationForestDetector {
  readonly modelName = "IsolationForest-TS";
  readonly modelVersion = "2.0.0-ts";
  readonly threshold = 0.56;
  private trees: IsoNode[] = [];
  private sampleSize = 128;
  private featureMean: number[] = [];
  private featureStd: number[] = [];

  constructor(seed = 42) {
    const rng = new SeededRng(seed);
    const nodeTypes = ["gateway", "cloud", "server", "database", "endpoint"] as const;
    const dataset: number[][] = [];
    for (let i = 0; i < 600; i += 1) {
      const nt = nodeTypes[i % nodeTypes.length];
      dataset.push(featuresToVector(generateEventFeatures("normal", nt, rng, 1.0)));
    }

    const dims = FEATURE_NAMES.length;
    this.featureMean = Array(dims).fill(0);
    this.featureStd = Array(dims).fill(1);
    for (const row of dataset) {
      for (let j = 0; j < dims; j += 1) this.featureMean[j] += row[j];
    }
    for (let j = 0; j < dims; j += 1) this.featureMean[j] /= dataset.length;
    const vars = Array(dims).fill(0);
    for (const row of dataset) {
      for (let j = 0; j < dims; j += 1) {
        const d = row[j] - this.featureMean[j];
        vars[j] += d * d;
      }
    }
    for (let j = 0; j < dims; j += 1) {
      this.featureStd[j] = Math.max(1e-6, Math.sqrt(vars[j] / dataset.length));
    }

    // Build 64 isolation trees on normalized feature vectors
    const standardized = dataset.map((row) =>
      row.map((v, j) => (v - this.featureMean[j]) / this.featureStd[j]),
    );
    const maxDepth = Math.ceil(Math.log2(this.sampleSize));
    for (let t = 0; t < 64; t += 1) {
      const sub: number[][] = [];
      for (let s = 0; s < this.sampleSize; s += 1) {
        sub.push(standardized[rng.int(0, standardized.length)]);
      }
      this.trees.push(buildIsoTree(sub, 0, maxDepth, rng));
    }
  }

  evaluate(features: TelemetryFeatures): DetectionResult {
    const raw = featuresToVector(features);
    const zVec = raw.map((v, j) => (v - this.featureMean[j]) / this.featureStd[j]);

    let totalPath = 0;
    for (const tree of this.trees) {
      totalPath += pathLength(tree, zVec, 0);
    }
    const meanPath = totalPath / this.trees.length;
    const isoRaw = Math.pow(2, -meanPath / harmonicC(this.sampleSize));
    // Rescale typical normal (~0.38-0.48) vs anomalous (~0.56-0.78) onto crisp [0, 1] score
    const anomalyScore = roundTo(clamp((isoRaw - 0.34) / 0.38, 0.0, 1.0), 4);
    const isAnomaly = anomalyScore >= this.threshold;
    const distance = Math.abs(anomalyScore - this.threshold);
    const confidence = roundTo(clamp(0.5 + distance * 1.35, 0.5, 0.995), 4);

    const contributions: FeatureContributionItem[] = FEATURE_NAMES.map((name, j) => {
      const z = zVec[j];
      const absZ = Math.abs(z);
      const direction: "high" | "low" = z >= 0 ? "high" : "low";
      return {
        feature: name,
        label: FEATURE_LABELS[name],
        value: roundTo(raw[j], name === "bytes_out_ratio" ? 4 : 2),
        z_score: roundTo(z, 3),
        abs_z_score: roundTo(absZ, 3),
        contribution: roundTo(Math.min(1.0, absZ / 8), 4),
        direction,
      };
    }).sort((a, b) => b.abs_z_score - a.abs_z_score);

    return {
      anomaly_score: anomalyScore,
      is_anomaly: isAnomaly,
      confidence,
      threshold: this.threshold,
      model_name: this.modelName,
      model_version: this.modelVersion,
      anomaly_score_definition: "Normalized Isolation Forest path-length score in [0, 1]; >= threshold flags anomaly.",
      confidence_definition: "Distance from decision boundary mapped to [0.5, 0.995] in synthetic ensemble space.",
      feature_contributions: {
        top_features: contributions.slice(0, 5),
        global_baseline: NODE_TYPE_BASELINES.global.mean,
      },
    };
  }

  metadata() {
    return {
      model_name: this.modelName,
      model_version: this.modelVersion,
      threshold: this.threshold,
      trees: this.trees.length,
      feature_count: FEATURE_NAMES.length,
      synthetic_trained: true,
    };
  }
}

let _singletonDetector: IsolationForestDetector | null = null;
export function getDetector(): IsolationForestDetector {
  if (!_singletonDetector) {
    _singletonDetector = new IsolationForestDetector(42);
  }
  return _singletonDetector;
}

export function classifyDetection(
  result: DetectionResult,
  nodeCriticality: number,
  scenarioTag?: string,
  features?: TelemetryFeatures,
): ClassificationResult {
  const top = result.feature_contributions.top_features ?? [];
  const leadFeature = top[0]?.feature ?? "";

  let threatCategory = "Anomalous network behavior";
  if (scenarioTag?.includes("credential") || leadFeature === "auth_failures" || (features && features.auth_failures >= 10)) {
    threatCategory = "Suspicious authentication activity";
  } else if (scenarioTag?.includes("exfil") || leadFeature === "bytes_out_ratio" || (features && features.bytes_out_ratio >= 0.72)) {
    threatCategory = "Unusual data transfer";
  } else if (scenarioTag?.includes("resource") || leadFeature === "cpu_utilization" || leadFeature === "memory_utilization") {
    threatCategory = "Abnormal resource utilization";
  } else if (scenarioTag?.includes("flood") || leadFeature === "connection_frequency") {
    threatCategory = "Unexpected connection patterns";
  } else if (scenarioTag === "normal" && !result.is_anomaly) {
    threatCategory = "Normal baseline traffic";
  }

  const weighted = result.anomaly_score * 0.75 + (clamp(nodeCriticality, 1, 5) / 5) * 0.25;
  let severity: Severity = "LOW";
  if (weighted >= 0.84) severity = "CRITICAL";
  else if (weighted >= 0.68) severity = "HIGH";
  else if (weighted >= 0.48 || result.is_anomaly) severity = "MEDIUM";

  const driversText =
    top
      .slice(0, 3)
      .map((t) => `${t.label} (${t.direction}, z=${t.z_score})`)
      .join(", ") || "baseline telemetry vector";

  return {
    threat_category: threatCategory,
    severity,
    explanation: `${threatCategory} detected with anomaly score ${result.anomaly_score.toFixed(3)} driven by ${driversText}.`,
    classification_reason: `Primary statistical driver '${leadFeature || "composite"}' with asset criticality ${nodeCriticality}/5.`,
  };
}
