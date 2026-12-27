import type { SqliteDb } from "../db/sqlite.js";
import { parseJsonSafe, uid, utcNowIso } from "../utils/security.js";

export function auditLog(
  db: SqliteDb,
  params: {
    actor: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    outcome?: string;
    details?: Record<string, unknown>;
  },
): void {
  db.prepare(
    `INSERT INTO audit_logs (timestamp, actor, action, target_type, target_id, outcome, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    utcNowIso(),
    params.actor,
    params.action,
    params.targetType,
    params.targetId ?? null,
    params.outcome ?? "success",
    JSON.stringify(params.details ?? {}),
  );
}

export function recordPhase5Audit(
  db: SqliteDb,
  params: {
    actor: string;
    action: string;
    objectType: string;
    objectId: string;
    outcome?: string;
    details?: Record<string, unknown>;
  },
): string {
  const eventUid = uid("AUD5");
  db.prepare(
    `INSERT INTO phase5_audit_events (event_uid, actor, action, object_type, object_id, outcome, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    eventUid,
    params.actor,
    params.action,
    params.objectType,
    params.objectId,
    params.outcome ?? "success",
    JSON.stringify(params.details ?? {}),
    utcNowIso(),
  );
  return eventUid;
}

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

export function listUnifiedAuditEvents(
  db: SqliteDb,
  opts?: {
    source?: "all" | "platform" | "threat_intel";
    action?: string;
    actor?: string;
    outcome?: string;
    hours?: number;
    page?: number;
    pageSize?: number;
  },
) {
  const source = opts?.source ?? "all";
  const page = Math.max(1, opts?.page ?? 1);
  const pageSize = Math.max(1, Math.min(opts?.pageSize ?? 50, 100));
  const cutoffIso = opts?.hours
    ? new Date(Date.now() - opts.hours * 3600_000).toISOString()
    : null;

  const items: MergedAuditRecord[] = [];

  if (source === "all" || source === "platform") {
    const conds: string[] = [];
    const params: Array<string | number> = [];
    if (cutoffIso) {
      conds.push("timestamp >= ?");
      params.push(cutoffIso);
    }
    if (opts?.action) {
      conds.push("LOWER(action) LIKE ?");
      params.push(`%${opts.action.trim().toLowerCase()}%`);
    }
    if (opts?.actor) {
      conds.push("LOWER(actor) LIKE ?");
      params.push(`%${opts.actor.trim().toLowerCase()}%`);
    }
    if (opts?.outcome) {
      conds.push("outcome = ?");
      params.push(opts.outcome);
    }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const rows = db
      .prepare(`SELECT * FROM audit_logs ${where} ORDER BY timestamp DESC, id DESC LIMIT 500`)
      .all(...params) as Array<Record<string, unknown>>;

    for (const r of rows) {
      items.push({
        uid: `AUD-${r.id}`,
        source: "platform",
        timestamp: String(r.timestamp),
        actor: String(r.actor),
        action: String(r.action),
        object_type: String(r.target_type),
        object_id: r.target_id ? String(r.target_id) : "—",
        outcome: String(r.outcome),
        details: parseJsonSafe<Record<string, unknown>>(r.details_json as string, {}),
      });
    }
  }

  if (source === "all" || source === "threat_intel") {
    const conds: string[] = [];
    const params: Array<string | number> = [];
    if (cutoffIso) {
      conds.push("created_at >= ?");
      params.push(cutoffIso);
    }
    if (opts?.action) {
      conds.push("LOWER(action) LIKE ?");
      params.push(`%${opts.action.trim().toLowerCase()}%`);
    }
    if (opts?.actor) {
      conds.push("LOWER(actor) LIKE ?");
      params.push(`%${opts.actor.trim().toLowerCase()}%`);
    }
    if (opts?.outcome) {
      conds.push("outcome = ?");
      params.push(opts.outcome);
    }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const rows = db
      .prepare(`SELECT * FROM phase5_audit_events ${where} ORDER BY created_at DESC, id DESC LIMIT 500`)
      .all(...params) as Array<Record<string, unknown>>;

    for (const r of rows) {
      items.push({
        uid: String(r.event_uid),
        source: "threat_intel",
        timestamp: String(r.created_at),
        actor: String(r.actor),
        action: String(r.action),
        object_type: String(r.object_type),
        object_id: String(r.object_id),
        outcome: String(r.outcome),
        details: parseJsonSafe<Record<string, unknown>>(r.details_json as string, {}),
      });
    }
  }

  items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const total = items.length;
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total,
  };
}

export function auditSummary(db: SqliteDb) {
  const p1 = (db.prepare("SELECT COUNT(*) as c FROM audit_logs").get() as { c: number }).c;
  const p5 = (db.prepare("SELECT COUNT(*) as c FROM phase5_audit_events").get() as { c: number }).c;
  const ev = (db.prepare("SELECT COUNT(*) as c FROM platform_events").get() as { c: number }).c;

  const counts = new Map<string, number>();
  for (const r of db.prepare("SELECT action, COUNT(*) as c FROM audit_logs GROUP BY action").all() as Array<{ action: string; c: number }>) {
    counts.set(r.action, (counts.get(r.action) ?? 0) + r.c);
  }
  for (const r of db.prepare("SELECT action, COUNT(*) as c FROM phase5_audit_events GROUP BY action").all() as Array<{ action: string; c: number }>) {
    counts.set(r.action, (counts.get(r.action) ?? 0) + r.c);
  }

  const topActions = Array.from(counts.entries())
    .map(([action, count]) => ({ action, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return {
    total_audit_records: p1 + p5,
    platform_audit_count: p1,
    threat_intel_audit_count: p5,
    event_bus_count: ev,
    top_actions: topActions,
  };
}
