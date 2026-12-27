import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import { type Phase5IncidentStatus, type Severity } from "../types.js";
export declare const LEGACY_TO_P5_STATUS: Record<string, Phase5IncidentStatus>;
export declare const P5_TO_LEGACY_STATUS: Record<Phase5IncidentStatus, string>;
export declare const ALLOWED_TRANSITIONS: Record<Phase5IncidentStatus, Phase5IncidentStatus[]>;
export declare function severityToPriority(severity: string): string;
export declare function updateAssetThreatPosture(db: SqliteDb, nodeId: number, severity: Severity, indicatorTag?: string): string;
export declare function ensureLinkedPhase5Incident(db: SqliteDb, legacyIncidentId: number, opts?: {
    campaignUid?: string | null;
    actor?: string;
}): string;
export declare function syncFromLegacyIncident(db: SqliteDb, legacyIncidentId: number, actor: string, eventName: string): void;
export declare function syncFromPhase5Incident(db: SqliteDb, p5Row: Record<string, unknown>, actor: string, eventName: string): void;
export declare function transitionPhase5Incident(db: SqliteDb, incidentUid: string, newStatus: Phase5IncidentStatus, actor: string, note?: string, eventBus?: SharedEventBus): {
    incident_uid: string;
    status: Phase5IncidentStatus;
    timeline: Record<string, unknown>[];
};
