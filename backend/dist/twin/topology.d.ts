import type { SqliteDb } from "../db/sqlite.js";
import type { NodeType } from "../types.js";
export declare const NODE_COMPOSITION: ReadonlyArray<readonly [NodeType, number, number]>;
export declare const PREFIXES: Record<NodeType, string>;
export declare const NODE_TYPE_ZONE: Record<NodeType, string>;
export declare const CRITICALITY: Record<NodeType, number>;
export declare const EXPOSURE: Record<NodeType, number>;
export declare function seedEnterpriseTwin(db: SqliteDb, seed?: number): void;
