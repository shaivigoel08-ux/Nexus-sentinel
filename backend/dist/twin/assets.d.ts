import type { Settings } from "../config.js";
import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import { type MonitoringLevel, type NetworkNodeOut, type NodeStatus, type NodeType } from "../types.js";
export declare function recalculateAssetRisk(db: SqliteDb, nodeId: number): number;
export declare function applyAssetContainment(db: SqliteDb, nodeId: number, targetStatus?: "isolated" | "quarantined"): {
    beforeStatus: string;
    nodeStatus: string;
    disabledConnectionIds: number[];
};
export declare function restoreAssetConnectivity(db: SqliteDb, nodeId: number, opts?: {
    connectionIds?: number[];
    targetStatus?: NodeStatus;
}): number;
export declare function nodeRowToOut(db: SqliteDb, row: Record<string, unknown>, counts?: {
    connMap?: Map<number, number>;
    incMap?: Map<number, number>;
}): NetworkNodeOut;
export declare function nodesToOut(db: SqliteDb, rows: Array<Record<string, unknown>>): NetworkNodeOut[];
export declare function registerAsset(db: SqliteDb, settings: Settings, eventBus: SharedEventBus, payload: {
    code: string;
    name: string;
    node_type: NodeType;
    zone?: string;
    criticality?: number;
    exposure?: number;
    synthetic_ip?: string | null;
    hostname?: string | null;
    os_name?: string | null;
    service_roles?: string[];
    owner?: string | null;
    monitoring_level?: MonitoringLevel;
}, approvalToken?: string | null): NetworkNodeOut;
export declare function updateAsset(db: SqliteDb, settings: Settings, eventBus: SharedEventBus, nodeId: number, payload: {
    name?: string;
    criticality?: number;
    exposure?: number;
    lifecycle_status?: string;
    monitoring_level?: MonitoringLevel;
    owner?: string;
    service_roles?: string[];
}, approvalToken?: string | null): NetworkNodeOut;
export declare function getNetworkSummary(db: SqliteDb): {
    total_assets: number;
    assets_by_status: {
        healthy: number;
        suspicious: number;
        compromised: number;
        isolated: number;
        quarantined: number;
        recovering: number;
    };
    monitoring_levels: {
        standard: number;
        elevated: number;
    };
    connections_by_policy_status: {
        permitted: number;
        restricted: number;
        prohibited: number;
        unclassified: number;
    };
    connections_by_enforcement: {
        unblocked: number;
        restricted: number;
        blocked: number;
    };
    generated_at: string;
};
