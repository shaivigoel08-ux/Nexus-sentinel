import type { Settings } from "../config.js";
import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
export interface ActionCatalogueEntry {
    label: string;
    risk_level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    requires_approval: boolean;
    target_hint: string;
    description: string;
    consequences: string;
    simulated_only: boolean;
}
export declare const RESPONSE_CATALOGUE: Record<string, ActionCatalogueEntry>;
export interface TimelineStep {
    step: string;
    status: "completed" | "pending" | "failed" | "rolled_back";
    timestamp: string;
    actor: string;
    detail: string;
}
export interface StateDiffEntry {
    target: string;
    field: string;
    before: unknown;
    after: unknown;
}
interface TargetValidationResult {
    valid: boolean;
    error?: string;
    node?: Record<string, unknown>;
    connections?: Array<Record<string, unknown>>;
    indicator?: Record<string, unknown>;
    normalizedTarget: string;
}
export declare function validateActionTarget(db: SqliteDb, actionType: string, targetRef: string, p5Inc: Record<string, unknown>, parameters?: Record<string, unknown>): TargetValidationResult;
export declare function requestResponseAction(db: SqliteDb, payload: {
    incident_id: number;
    action_type: string;
    target_ref: string;
    idempotency_key: string;
    parameters?: Record<string, unknown>;
    playbook_run_uid?: string | null;
}, actor: string, eventBus?: SharedEventBus): {
    created: boolean;
    execution: {
        execution_uid: string;
        incident_id: number;
        action_type: string;
        risk_level: string;
        target_ref: string;
        status: string;
        simulated: boolean;
        requires_approval: boolean;
        validation_status: string;
        requested_by: string;
        approved_by: string | null;
        rejected_by: string | null;
        before_state: Record<string, unknown>;
        after_state: Record<string, unknown>;
        state_diff: StateDiffEntry[];
        timeline: TimelineStep[];
        related_alert_uids: string[];
        playbook_run_uid: string | null;
        error_message: string | null;
        outcome_message: string | null;
        requested_at: string;
        decided_at: string | null;
        executed_at: string | null;
        rolled_back_at: string | null;
    };
};
export declare function approveAndExecuteResponseAction(db: SqliteDb, executionUid: string, actor: string, opts?: {
    reason?: string;
    simulateFailure?: boolean;
}, eventBus?: SharedEventBus): {
    execution_uid: string;
    incident_id: number;
    action_type: string;
    risk_level: string;
    target_ref: string;
    status: string;
    simulated: boolean;
    requires_approval: boolean;
    validation_status: string;
    requested_by: string;
    approved_by: string | null;
    rejected_by: string | null;
    before_state: Record<string, unknown>;
    after_state: Record<string, unknown>;
    state_diff: StateDiffEntry[];
    timeline: TimelineStep[];
    related_alert_uids: string[];
    playbook_run_uid: string | null;
    error_message: string | null;
    outcome_message: string | null;
    requested_at: string;
    decided_at: string | null;
    executed_at: string | null;
    rolled_back_at: string | null;
};
export declare function rejectResponseAction(db: SqliteDb, executionUid: string, actor: string, reason?: string, eventBus?: SharedEventBus): {
    execution_uid: string;
    incident_id: number;
    action_type: string;
    risk_level: string;
    target_ref: string;
    status: string;
    simulated: boolean;
    requires_approval: boolean;
    validation_status: string;
    requested_by: string;
    approved_by: string | null;
    rejected_by: string | null;
    before_state: Record<string, unknown>;
    after_state: Record<string, unknown>;
    state_diff: StateDiffEntry[];
    timeline: TimelineStep[];
    related_alert_uids: string[];
    playbook_run_uid: string | null;
    error_message: string | null;
    outcome_message: string | null;
    requested_at: string;
    decided_at: string | null;
    executed_at: string | null;
    rolled_back_at: string | null;
};
export declare function rollbackResponseAction(db: SqliteDb, executionUid: string, actor: string, reason?: string, eventBus?: SharedEventBus): {
    execution_uid: string;
    incident_id: number;
    action_type: string;
    risk_level: string;
    target_ref: string;
    status: string;
    simulated: boolean;
    requires_approval: boolean;
    validation_status: string;
    requested_by: string;
    approved_by: string | null;
    rejected_by: string | null;
    before_state: Record<string, unknown>;
    after_state: Record<string, unknown>;
    state_diff: StateDiffEntry[];
    timeline: TimelineStep[];
    related_alert_uids: string[];
    playbook_run_uid: string | null;
    error_message: string | null;
    outcome_message: string | null;
    requested_at: string;
    decided_at: string | null;
    executed_at: string | null;
    rolled_back_at: string | null;
};
export declare function approveLegacyContainment(db: SqliteDb, settings: Settings, params: {
    incidentId: number;
    approvalToken?: string | null;
    actor?: string;
    note?: string | null;
}, eventBus?: SharedEventBus, emitEvents?: boolean): {
    message: string;
    action: {
        id: number;
        incident_id: number;
        recommendation_id: number | null;
        action_type: string;
        status: string;
        actor: string;
        approval_note: string | null;
        requested_at: string;
        executed_at: string | null;
        details: Record<string, unknown>;
        result: {
            simulated: boolean;
        };
    };
    incident_id: number;
    incident_status: string;
    node_code: string;
    node_status: string;
    simulated: boolean;
};
export declare function rejectLegacyContainment(db: SqliteDb, settings: Settings, params: {
    incidentId: number;
    approvalToken?: string | null;
    actor?: string;
    reason?: string | null;
}, eventBus?: SharedEventBus): {
    message: string;
    action: {
        id: number;
        incident_id: number;
        recommendation_id: number | null;
        action_type: string;
        status: string;
        actor: string;
        approval_note: string | null;
        requested_at: string;
        executed_at: string | null;
        details: Record<string, unknown>;
        result: {
            simulated: boolean;
        };
    };
    incident_id: number;
    incident_status: string;
    simulated: boolean;
};
export declare function recoverLegacyNode(db: SqliteDb, settings: Settings, params: {
    incidentId: number;
    approvalToken?: string | null;
    actor?: string;
    note?: string | null;
}, eventBus?: SharedEventBus, emitEvents?: boolean): {
    message: string;
    action: {
        id: number;
        incident_id: number;
        recommendation_id: number | null;
        action_type: string;
        status: string;
        actor: string;
        approval_note: string | null;
        requested_at: string;
        executed_at: string | null;
        details: Record<string, unknown>;
        result: {
            simulated: boolean;
        };
    };
    incident_id: number;
    incident_status: string;
    node_code: string;
    node_status: string;
    simulated: boolean;
};
export declare function formatExecution(row: Record<string, unknown>): {
    execution_uid: string;
    incident_id: number;
    action_type: string;
    risk_level: string;
    target_ref: string;
    status: string;
    simulated: boolean;
    requires_approval: boolean;
    validation_status: string;
    requested_by: string;
    approved_by: string | null;
    rejected_by: string | null;
    before_state: Record<string, unknown>;
    after_state: Record<string, unknown>;
    state_diff: StateDiffEntry[];
    timeline: TimelineStep[];
    related_alert_uids: string[];
    playbook_run_uid: string | null;
    error_message: string | null;
    outcome_message: string | null;
    requested_at: string;
    decided_at: string | null;
    executed_at: string | null;
    rolled_back_at: string | null;
};
export declare function formatLegacyAction(row: Record<string, unknown>): {
    id: number;
    incident_id: number;
    recommendation_id: number | null;
    action_type: string;
    status: string;
    actor: string;
    approval_note: string | null;
    requested_at: string;
    executed_at: string | null;
    details: Record<string, unknown>;
    result: {
        simulated: boolean;
    };
};
export {};
