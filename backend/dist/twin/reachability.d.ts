import type { SqliteDb } from "../db/sqlite.js";
export type ReachabilityMode = "effective" | "permitted_only" | "policy_compliant";
export interface ReachabilityPath {
    hop_count: number;
    node_codes: string[];
    connection_ids: number[];
    edges: Array<{
        connection_id: number;
        source_code: string;
        target_code: string;
        policy_status: string;
        enforcement_state: string;
    }>;
}
export interface ReachabilityResult {
    source_code: string;
    destination_code: string;
    mode: ReachabilityMode;
    reachable: boolean;
    max_hops_applied: number;
    paths: ReachabilityPath[];
    exclusions: string[];
}
export declare function computeReachability(db: SqliteDb, params: {
    source: string;
    destination: string;
    mode?: ReachabilityMode;
    protocol?: string | null;
    destinationPort?: number | null;
    maxHops?: number;
    maxPaths?: number;
}): ReachabilityResult;
