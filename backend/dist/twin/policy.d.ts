import type { SqliteDb } from "../db/sqlite.js";
import type { PolicyStatus } from "../types.js";
export declare function ensureDefaultPolicies(db: SqliteDb): void;
export interface PolicyEvaluationResult {
    source_code: string;
    destination_code: string;
    source_zone: string;
    destination_zone: string;
    policy_status: PolicyStatus;
    matched_rule_uid: string | null;
    matched_rule_id: number | null;
    reason: string;
    evaluated_at: string;
}
export declare function evaluatePolicy(db: SqliteDb, params: {
    sourceNode: {
        id: number;
        code: string;
        zone: string;
    };
    destinationNode: {
        id: number;
        code: string;
        zone: string;
    };
    protocol?: string | null;
    destinationPort?: number | null;
}): PolicyEvaluationResult;
export declare function classifyConnections(db: SqliteDb, opts?: {
    batchSize?: number;
    offset?: number;
    reevaluate?: boolean;
}): {
    total_evaluated: number;
    permitted: number;
    restricted: number;
    prohibited: number;
    unclassified: number;
};
