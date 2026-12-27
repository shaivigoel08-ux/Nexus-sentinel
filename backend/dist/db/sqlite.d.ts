import { DatabaseSync } from "node:sqlite";
export type SqliteDb = DatabaseSync;
export declare function openDatabase(dbPath: string): DatabaseSync;
export declare function initSchema(db: DatabaseSync): void;
