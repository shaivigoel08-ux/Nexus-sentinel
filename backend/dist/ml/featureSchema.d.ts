import type { NodeType, TelemetryFeatures } from "../types.js";
import { SeededRng } from "../utils/security.js";
export declare const FEATURE_NAMES: readonly (keyof TelemetryFeatures)[];
export declare const FEATURE_LABELS: Record<keyof TelemetryFeatures, string>;
export declare const FEATURE_BOUNDS: Record<keyof TelemetryFeatures, [number, number]>;
interface BaselineSpec {
    mean: TelemetryFeatures;
    std: TelemetryFeatures;
}
export declare const NODE_TYPE_BASELINES: Record<NodeType | "global", BaselineSpec>;
export declare const SCENARIO_TO_CATEGORY: Record<string, string>;
export declare function generateEventFeatures(scenario: string, nodeType: NodeType | string, rng: SeededRng, intensity?: number): TelemetryFeatures;
export declare function coerceAndValidateFeatures(input: Partial<Record<keyof TelemetryFeatures, unknown>>, nodeType: string): {
    features: TelemetryFeatures;
    missingFeatures: string[];
    validationFallback: boolean;
};
export declare function featuresToVector(f: TelemetryFeatures): number[];
export {};
