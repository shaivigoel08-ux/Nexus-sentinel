import type { Settings } from "../config.js";
import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import { type EnforcementState } from "../types.js";
export declare function applyConnectionRemediation(db: SqliteDb, settings: Settings, eventBus: SharedEventBus, params: {
    connectionId: number;
    actionType: "block_connection" | "restrict_connection" | "restore_connection";
    approvalToken?: string | null;
    actor?: string;
    reason?: string;
    expectedEnforcementState?: EnforcementState | null;
}): {
    connection_id: number;
    source_code: string;
    target_code: string;
    action_type: "block_connection" | "restrict_connection" | "restore_connection";
    previous_enforcement_state: EnforcementState;
    enforcement_state: EnforcementState;
    active: boolean;
    actor: string;
    reason: string;
    simulated: boolean;
    timestamp: string;
};
