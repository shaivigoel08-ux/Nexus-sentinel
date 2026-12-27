import type { SqliteDb } from "../db/sqlite.js";
export declare function auditLog(db: SqliteDb, params: {
    actor: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    outcome?: string;
    details?: Record<string, unknown>;
}): void;
export declare function recordPhase5Audit(db: SqliteDb, params: {
    actor: string;
    action: string;
    objectType: string;
    objectId: string;
    outcome?: string;
    details?: Record<string, unknown>;
}): string;
export interface MergedAuditRecord {
    uid: string;
    source: "platform" | "threat_intel";
    timestamp: string;
    actor: string;
    action: string;
    object_type: string;
    object_id: string;
    outcome: string;
    details: Record<string, unknown>;
}
export declare function listUnifiedAuditEvents(db: SqliteDb, opts?: {
    source?: "all" | "platform" | "threat_intel";
    action?: string;
    actor?: string;
    outcome?: string;
    hours?: number;
    page?: number;
    pageSize?: number;
}): {
    items: MergedAuditRecord[];
    total: number;
};
export declare function auditSummary(db: SqliteDb): {
    total_audit_records: number;
    platform_audit_count: number;
    threat_intel_audit_count: number;
    event_bus_count: number;
    top_actions: {
        action: string;
        count: number;
    }[];
};
