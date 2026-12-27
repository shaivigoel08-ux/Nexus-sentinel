import type { Settings } from "./config.js";
import type { SqliteDb } from "./db/sqlite.js";
import type { SharedEventBus } from "./events/bus.js";
export declare function ensureSeeded(db: SqliteDb, settings: Settings, seed?: number, eventBus?: SharedEventBus): void;
export declare function resetAndReseed(db: SqliteDb, settings: Settings, seed?: number, eventBus?: SharedEventBus): void;
