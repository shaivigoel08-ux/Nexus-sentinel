import type { Settings } from "./config.js";
import type { SqliteDb } from "./db/sqlite.js";
import type { SharedEventBus } from "./events/bus.js";
import type { SimulationEngine } from "./simulation/engine.js";
export interface AppContext {
    settings: Settings;
    db: SqliteDb;
    eventBus: SharedEventBus;
    engine: SimulationEngine;
}
