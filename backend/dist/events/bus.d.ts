import type { SqliteDb } from "../db/sqlite.js";
import type { DomainEventRecord } from "../types.js";
export type EventSubscriber = (event: DomainEventRecord) => void;
export declare const ALLOWED_EVENT_CHANNELS: Set<string>;
export declare class SharedEventBus {
    private history;
    private maxHistory;
    private subscribers;
    subscribe(fn: EventSubscriber): () => void;
    publish(input: Omit<DomainEventRecord, "event_uid" | "timestamp" | "severity"> & {
        event_uid?: string;
        timestamp?: string;
        severity?: string;
    }, db?: SqliteDb): DomainEventRecord;
    recent(opts?: {
        channel?: string;
        event_type?: string;
        limit?: number;
    }): DomainEventRecord[];
    clear(): void;
}
