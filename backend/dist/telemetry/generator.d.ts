import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
export declare const SINGLE_VECTOR_SCENARIOS: Set<string>;
export declare const CAMPAIGN_DEFINITIONS: Record<string, {
    name: string;
    description: string;
    stages: Array<{
        stage_id: string;
        category: string;
        vector: string;
        severity: string;
    }>;
}>;
export declare function generateTelemetryBatch(db: SqliteDb, opts: {
    count?: number;
    scenario?: string;
    targetNodeCode?: string | null;
    seed?: number;
    sessionId?: number | null;
    sourceIp?: string | null;
    destinationIp?: string | null;
    observableDomain?: string | null;
    fileHash?: string | null;
    intensity?: number;
    eventBus?: SharedEventBus;
    emitEvents?: boolean;
}): {
    generated: number;
    scenario: string;
    target_node_code: string | null;
    detections_created: number;
    suppressed_duplicates: number;
    incidents_created: number;
    model_version: string;
    events: Record<string, unknown>[];
};
export declare function telemetryStats(db: SqliteDb): {
    total_events: number;
    normal_events: number;
    anomalous_scenario_events: number;
    ml_detections: number;
    synthetic_only: boolean;
};
export declare function generateAndPersistDataset(db: SqliteDb, opts: {
    name: string;
    seed?: number;
    normalCount?: number;
    anomalyCounts?: Record<string, number>;
    intensity?: number;
}): {
    dataset_uid: string;
    name: string;
    seed: number;
    event_count: number;
    label_distribution: Record<string, number>;
};
export declare function generatePhase3Campaign(db: SqliteDb, opts: {
    scenarioId: string;
    sourceNodeCode?: string | null;
    targetNodeCode?: string | null;
    seed?: number;
    maxEvents?: number;
    intensity?: number;
    eventBus?: SharedEventBus;
}): {
    campaign_uid: string;
    scenario_id: string;
    name: string;
    stages_executed: string[];
    detections_created: number;
};
