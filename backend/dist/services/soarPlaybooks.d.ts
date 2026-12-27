import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import type { Severity } from "../types.js";
export interface PlaybookStepSpec {
    step_order: number;
    action_type: string;
    target_strategy: "source_node" | "destination_node" | "connection" | "observable_ip" | "synthetic_account" | "synthetic_file" | "custom";
    custom_target?: string;
    require_human_approval: boolean;
    rollback_on_failure?: boolean;
    parameters?: Record<string, unknown>;
}
export interface PlaybookConditions {
    min_severity?: Severity;
    min_risk_score?: number;
    categories?: string[];
    rule_uids?: string[];
}
export interface SoarPlaybookRecord {
    id: number;
    playbook_uid: string;
    name: string;
    description: string;
    enabled: boolean;
    trigger_event_type: string;
    conditions: PlaybookConditions;
    steps: PlaybookStepSpec[];
    require_approval: boolean;
    auto_rollback_on_failure: boolean;
    runs_count: number;
    is_builtin: boolean;
    created_by: string;
    created_at: string;
    updated_at: string;
}
export declare function ensureDefaultPlaybooks(db: SqliteDb): void;
export declare function listPlaybooks(db: SqliteDb): SoarPlaybookRecord[];
export declare function getPlaybook(db: SqliteDb, playbookUid: string): SoarPlaybookRecord;
export declare function createPlaybook(db: SqliteDb, body: Record<string, unknown>, actor: string, eventBus?: SharedEventBus): SoarPlaybookRecord;
export declare function updatePlaybook(db: SqliteDb, playbookUid: string, patch: Record<string, unknown>, actor: string, eventBus?: SharedEventBus): SoarPlaybookRecord;
export declare function deletePlaybook(db: SqliteDb, playbookUid: string, actor: string): {
    deleted: boolean;
    playbook_uid: string;
};
export declare function executePlaybook(db: SqliteDb, playbookUid: string, opts: {
    incidentId: number;
    actor: string;
    triggerEventUid?: string | null;
    detectionUid?: string | null;
    targetOverride?: string | null;
    eventBus?: SharedEventBus;
}): {
    id: number;
    run_uid: string;
    playbook_uid: string;
    playbook_name: string;
    trigger_event_uid: string | null;
    incident_id: number | null;
    detection_uid: string | null;
    target_node_code: string | null;
    status: string;
    step_results: Record<string, unknown>[];
    execution_uids: string[];
    started_at: string;
    completed_at: string | null;
};
export declare function rollbackPlaybookRun(db: SqliteDb, runUid: string, actor: string, reason?: string, eventBus?: SharedEventBus): {
    rolled_back_executions: string[];
    id: number;
    run_uid: string;
    playbook_uid: string;
    playbook_name: string;
    trigger_event_uid: string | null;
    incident_id: number | null;
    detection_uid: string | null;
    target_node_code: string | null;
    status: string;
    step_results: Record<string, unknown>[];
    execution_uids: string[];
    started_at: string;
    completed_at: string | null;
};
export declare function formatPlaybookRunRow(r: Record<string, unknown>): {
    id: number;
    run_uid: string;
    playbook_uid: string;
    playbook_name: string;
    trigger_event_uid: string | null;
    incident_id: number | null;
    detection_uid: string | null;
    target_node_code: string | null;
    status: string;
    step_results: Record<string, unknown>[];
    execution_uids: string[];
    started_at: string;
    completed_at: string | null;
};
export declare function listPlaybookRuns(db: SqliteDb, limit?: number): {
    id: number;
    run_uid: string;
    playbook_uid: string;
    playbook_name: string;
    trigger_event_uid: string | null;
    incident_id: number | null;
    detection_uid: string | null;
    target_node_code: string | null;
    status: string;
    step_results: Record<string, unknown>[];
    execution_uids: string[];
    started_at: string;
    completed_at: string | null;
}[];
export declare function listSandboxControls(db: SqliteDb, statusFilter?: string): {
    control_uid: string;
    execution_uid: string;
    control_type: string;
    target_ref: string;
    node_code: string | null;
    status: string;
    details: Record<string, unknown>;
    created_at: string;
    rolled_back_at: string | null;
}[];
export declare function attachSoarPlaybooksToEventBus(db: SqliteDb, eventBus: SharedEventBus): void;
