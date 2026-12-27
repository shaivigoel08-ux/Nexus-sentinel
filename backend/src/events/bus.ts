import type { SqliteDb } from "../db/sqlite.js";
import type { DomainEventRecord } from "../types.js";
import { uid, utcNowIso } from "../utils/security.js";

export type EventSubscriber = (event: DomainEventRecord) => void;

export const ALLOWED_EVENT_CHANNELS = new Set([
  "node",
  "telemetry",
  "detection",
  "incident",
  "response",
  "simulation",
  "threat_intel",
  "policy",
  "audit",
  "attack_path",
]);

export class SharedEventBus {
  private history: DomainEventRecord[] = [];
  private maxHistory = 300;
  private subscribers = new Set<EventSubscriber>();

  subscribe(fn: EventSubscriber): () => void {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  publish(
    input: Omit<DomainEventRecord, "event_uid" | "timestamp" | "severity"> & {
      event_uid?: string;
      timestamp?: string;
      severity?: string;
    },
    db?: SqliteDb,
  ): DomainEventRecord {
    const channel = ALLOWED_EVENT_CHANNELS.has(input.channel) ? input.channel : input.event_type;
    const record: DomainEventRecord = {
      event_uid: input.event_uid ?? uid("EVB"),
      event_type: input.event_type,
      channel,
      source_module: input.source_module,
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      severity: input.severity ?? "INFO",
      simulation_session_id: input.simulation_session_id ?? null,
      payload: input.payload ?? {},
      timestamp: input.timestamp ?? utcNowIso(),
    };

    if (db) {
      db.prepare(`
        INSERT OR IGNORE INTO platform_events
        (event_uid, event_type, channel, source_module, entity_type, entity_id, severity, simulation_session_id, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        record.event_uid,
        record.event_type,
        record.channel,
        record.source_module,
        record.entity_type,
        record.entity_id,
        record.severity,
        record.simulation_session_id ?? null,
        JSON.stringify(record.payload),
        record.timestamp,
      );
    }

    this.history.unshift(record);
    if (this.history.length > this.maxHistory) {
      this.history.length = this.maxHistory;
    }

    for (const sub of this.subscribers) {
      try {
        sub(record);
      } catch {
        // Isolate listener failures so one bad WS client never blocks pipeline.
      }
    }
    return record;
  }

  recent(opts?: { channel?: string; event_type?: string; limit?: number }): DomainEventRecord[] {
    const limit = Math.max(1, Math.min(opts?.limit ?? 50, 200));
    return this.history
      .filter((e) => {
        if (opts?.channel && e.channel !== opts.channel) return false;
        if (opts?.event_type && e.event_type !== opts.event_type) return false;
        return true;
      })
      .slice(0, limit);
  }

  clear(): void {
    this.history = [];
  }
}
