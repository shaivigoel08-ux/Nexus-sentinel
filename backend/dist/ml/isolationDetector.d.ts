import type { Severity, TelemetryFeatures } from "../types.js";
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
/**
 * Pure TypeScript Isolation Forest + standardized feature-driver baseline detector.
 * Deterministic training on seeded synthetic normal vectors across all 5 node types.
 */
export declare class IsolationForestDetector {
    readonly modelName = "IsolationForest-TS";
    readonly modelVersion = "2.0.0-ts";
    readonly threshold = 0.56;
    private trees;
    private sampleSize;
    private featureMean;
    private featureStd;
    constructor(seed?: number);
    evaluate(features: TelemetryFeatures): DetectionResult;
    metadata(): {
        model_name: string;
        model_version: string;
        threshold: number;
        trees: number;
        feature_count: number;
        synthetic_trained: boolean;
    };
}
export declare function getDetector(): IsolationForestDetector;
export declare function classifyDetection(result: DetectionResult, nodeCriticality: number, scenarioTag?: string, features?: TelemetryFeatures): ClassificationResult;
