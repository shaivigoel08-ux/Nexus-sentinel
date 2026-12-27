import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import type { DetectionResult } from "../ml/isolationDetector.js";
import { type Severity, type TelemetryFeatures } from "../types.js";
export type DetectionRuleType = "threshold" | "signature" | "correlation" | "anomaly";
export interface DetectionRuleConditions {
    min_auth_failures?: number;
    min_conn_freq?: number;
    min_failed_conns?: number;
    min_bytes_out_ratio?: number;
    min_traffic_bytes?: number;
    min_cpu?: number;
    min_memory?: number;
    min_packet_loss?: number;
    require_policy_prohibited?: boolean;
    blocked_ports?: number[];
    min_window_events?: number;
    min_distinct_categories?: number;
    require_ioc_or_multi_signal?: boolean;
    anomaly_threshold?: number;
    min_confidence?: number;
}
export interface DetectionRuleRecord {
    id: number;
    rule_uid: string;
    name: string;
    description: string;
    rule_type: DetectionRuleType;
    category: string;
    severity: Severity;
    enabled: boolean;
    priority: number;
    conditions: DetectionRuleConditions;
    window_seconds: number;
    suppression_window_seconds: number;
    mitre_technique: string;
    recommended_investigation: string;
    hits_count: number;
    suppressed_count: number;
    is_builtin: boolean;
    created_by: string;
    created_at: string;
    updated_at: string;
}
export interface RuleConditionMatch {
    metric: string;
    operator: string;
    threshold: number | string | boolean;
    observed: number | string | boolean;
    explanation: string;
}
export interface MatchedRuleResult {
    rule_uid: string;
    rule_name: string;
    rule_type: DetectionRuleType;
    category: string;
    severity: Severity;
    priority: number;
    mitre_technique: string;
    recommended_investigation: string;
    suppression_window_seconds: number;
    window_seconds: number;
    matched_conditions: RuleConditionMatch[];
    correlated_event_uids: string[];
    rule_score: number;
}
export declare function formatDetectionRuleRow(r: Record<string, unknown>): DetectionRuleRecord;
export declare function ensureDefaultDetectionRules(db: SqliteDb): void;
export declare function listDetectionRules(db: SqliteDb): DetectionRuleRecord[];
export declare function getDetectionRule(db: SqliteDb, ruleUid: string): DetectionRuleRecord;
export declare function createDetectionRule(db: SqliteDb, body: Record<string, unknown>, actor: string, eventBus?: SharedEventBus): DetectionRuleRecord;
export declare function updateDetectionRule(db: SqliteDb, ruleUid: string, patch: Record<string, unknown>, actor: string, eventBus?: SharedEventBus): DetectionRuleRecord;
export declare function deleteDetectionRule(db: SqliteDb, ruleUid: string, actor: string, eventBus?: SharedEventBus): {
    deleted: boolean;
    rule_uid: string;
};
interface RuleEvaluationInput {
    eventId: number;
    eventUid: string;
    timestamp: string;
    sourceNodeId: number;
    destinationNodeId?: number | null;
    destinationPort?: number | null;
    policyStatus?: string | null;
    features: TelemetryFeatures;
    detectorResult: DetectionResult;
    iocMatchCount: number;
    matchedIocValues: string[];
}
export declare function evaluateDetectionRules(db: SqliteDb, input: RuleEvaluationInput): MatchedRuleResult[];
export {};
