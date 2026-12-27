import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import { AppHttpError, type Phase5IncidentStatus, type Severity } from "../types.js";
import { parseJsonSafe, sanitizeText, uid, utcNowIso } from "../utils/security.js";
import { recalculateAssetRisk } from "../twin/assets.js";
import { auditLog, recordPhase5Audit } from "./audit.js";

export const LEGACY_TO_P5_STATUS: Record<string, Phase5IncidentStatus> = {
  open: "NEW",
  investigating: "INVESTIGATING",
  contained: "CONTAINED",
  recovered: "RESOLVED",
  dismissed: "CLOSED",
};

export const P5_TO_LEGACY_STATUS: Record<Phase5IncidentStatus, string> = {
  NEW: "open",
  TRIAGED: "open",
  INVESTIGATING: "investigating",
  CONTAINMENT_PENDING: "investigating",
  CONTAINED: "contained",
  RECOVERY: "contained",
  RESOLVED: "recovered",
  CLOSED: "dismissed",
};

export const ALLOWED_TRANSITIONS: Record<Phase5IncidentStatus, Phase5IncidentStatus[]> = {
  NEW: ["TRIAGED", "INVESTIGATING", "CLOSED"],
  TRIAGED: ["INVESTIGATING", "CONTAINMENT_PENDING", "RESOLVED", "CLOSED"],
  INVESTIGATING: ["CONTAINMENT_PENDING", "RESOLVED", "CLOSED"],
  CONTAINMENT_PENDING: ["CONTAINED", "INVESTIGATING", "RESOLVED"],
  CONTAINED: ["RECOVERY", "RESOLVED"],
  RECOVERY: ["RESOLVED", "CONTAINED"],
  RESOLVED: ["CLOSED", "INVESTIGATING"],
  CLOSED: [],
};

export function severityToPriority(severity: string): string {
  switch (severity.toUpperCase()) {
    case "CRITICAL":
      return "P1";
    case "HIGH":
      return "P2";
    case "MEDIUM":
      return "P3";
    default:
      return "P4";
  }
}

export function updateAssetThreatPosture(
  db: SqliteDb,
  nodeId: number,
  severity: Severity,
  indicatorTag?: string,
): string {
  const node = db
    .prepare("SELECT status, compromise_indicators_json FROM network_nodes WHERE id = ?")
    .get(nodeId) as { status: string; compromise_indicators_json: string } | undefined;
  if (!node) return "healthy";

  const indicators = parseJsonSafe<string[]>(node.compromise_indicators_json, []);
  if (indicatorTag && !indicators.includes(indicatorTag)) {
    indicators.push(indicatorTag);
  }
  const bounded = indicators.slice(-12);

  let nextStatus = node.status;
  if (node.status !== "isolated" && node.status !== "quarantined") {
    if (severity === "CRITICAL" || severity === "HIGH" || bounded.length >= 2) {
      nextStatus = "compromised";
    } else if (node.status === "healthy" || node.status === "recovering") {
      nextStatus = "suspicious";
    }
  }

  db.prepare(
    `UPDATE network_nodes SET status = ?, compromise_indicators_json = ?, updated_at = ? WHERE id = ?`,
  ).run(nextStatus, JSON.stringify(bounded), utcNowIso(), nodeId);
  recalculateAssetRisk(db, nodeId);
  return nextStatus;
}

export function ensureLinkedPhase5Incident(
  db: SqliteDb,
  legacyIncidentId: number,
  opts?: { campaignUid?: string | null; actor?: string },
): string {
  const leg = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(legacyIncidentId) as
    | Record<string, unknown>
    | undefined;
  if (!leg) throw new AppHttpError(404, "Security incident not found");

  if (leg.p5_incident_uid) {
    return String(leg.p5_incident_uid);
  }

  const p5Uid = uid("P5-INC");
  const sev = String(leg.severity ?? "HIGH");
  const priority = severityToPriority(sev);
  const legStatus = String(leg.status ?? "open");
  const p5Status = LEGACY_TO_P5_STATUS[legStatus] ?? "NEW";
  const now = utcNowIso();

  const timeline = [
    {
      event_type: "incident_created",
      actor: opts?.actor ?? "ml_engine",
      message: `Synchronized from ${leg.incident_uid}: ${leg.title}`,
      details: { legacy_incident_uid: leg.incident_uid },
      timestamp: now,
    },
  ];

  db.prepare(
    `INSERT INTO phase5_incidents
     (incident_uid, dedupe_key, title, description, severity, priority, risk_score, status,
      source_node_id, legacy_incident_id, campaign_uid, simulation_session_id, evidence_json, notes_json, timeline_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?)`,
  ).run(
    p5Uid,
    `leg-${legacyIncidentId}`,
    String(leg.title),
    `Unified incident linked from ML detection (${leg.incident_uid}).`,
    sev,
    priority,
    Number(leg.risk_score ?? 60),
    p5Status,
    leg.node_id as number,
    legacyIncidentId,
    opts?.campaignUid ?? (leg.campaign_uid as string | null) ?? null,
    leg.simulation_session_id as number | null,
    JSON.stringify(timeline),
    now,
    now,
  );

  db.prepare("UPDATE security_incidents SET p5_incident_uid = ? WHERE id = ?").run(p5Uid, legacyIncidentId);
  return p5Uid;
}

export function syncFromLegacyIncident(db: SqliteDb, legacyIncidentId: number, actor: string, eventName: string): void {
  const leg = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(legacyIncidentId) as
    | Record<string, unknown>
    | undefined;
  if (!leg) return;

  const p5Uid = ensureLinkedPhase5Incident(db, legacyIncidentId, { actor });
  const p5 = db.prepare("SELECT * FROM phase5_incidents WHERE incident_uid = ?").get(p5Uid) as
    | Record<string, unknown>
    | undefined;
  if (!p5) return;

  const mappedStatus = LEGACY_TO_P5_STATUS[String(leg.status)] ?? String(p5.status);
  const tl = parseJsonSafe<Array<Record<string, unknown>>>(p5.timeline_json as string, []);
  tl.push({
    event_type: eventName,
    actor,
    message: `Synchronized from Phase 1 incident ${leg.incident_uid} (${leg.status}).`,
    timestamp: utcNowIso(),
  });

  db.prepare(
    `UPDATE phase5_incidents SET status = ?, risk_score = ?, timeline_json = ?, updated_at = ? WHERE id = ?`,
  ).run(mappedStatus, Number(leg.risk_score ?? p5.risk_score), JSON.stringify(tl), utcNowIso(), p5.id as number);
}

export function syncFromPhase5Incident(
  db: SqliteDb,
  p5Row: Record<string, unknown>,
  actor: string,
  eventName: string,
): void {
  const legId = p5Row.legacy_incident_id as number | null;
  if (!legId) return;
  const leg = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(legId) as
    | Record<string, unknown>
    | undefined;
  if (!leg) return;

  const p5Status = String(p5Row.status) as Phase5IncidentStatus;
  const mappedLegacy = P5_TO_LEGACY_STATUS[p5Status] ?? String(leg.status);
  const tl = parseJsonSafe<Array<Record<string, unknown>>>(leg.timeline_json as string, []);
  tl.push({
    timestamp: utcNowIso(),
    event: eventName,
    actor,
    detail: `Synchronized from Phase 5 incident ${p5Row.incident_uid} (${p5Status}).`,
  });

  const closedAt = mappedLegacy === "recovered" || mappedLegacy === "dismissed" ? utcNowIso() : null;
  db.prepare(
    `UPDATE security_incidents SET status = ?, timeline_json = ?, updated_at = ?, closed_at = COALESCE(closed_at, ?) WHERE id = ?`,
  ).run(mappedLegacy, JSON.stringify(tl), utcNowIso(), closedAt, legId);

  if (mappedLegacy === "recovered" || mappedLegacy === "dismissed") {
    recalculateAssetRisk(db, Number(leg.node_id));
  }
}

export function transitionPhase5Incident(
  db: SqliteDb,
  incidentUid: string,
  newStatus: Phase5IncidentStatus,
  actor: string,
  note?: string,
  eventBus?: SharedEventBus,
) {
  const row = db.prepare("SELECT * FROM phase5_incidents WHERE incident_uid = ?").get(incidentUid) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new AppHttpError(404, `Incident '${incidentUid}' not found`);

  const curStatus = String(row.status) as Phase5IncidentStatus;
  const allowed = ALLOWED_TRANSITIONS[curStatus] ?? [];
  if (!allowed.includes(newStatus)) {
    throw new AppHttpError(
      409,
      `Transition ${curStatus} -> ${newStatus} is not allowed. Allowed: ${allowed.join(", ") || "none"}`,
    );
  }

  const now = utcNowIso();
  const tl = parseJsonSafe<Array<Record<string, unknown>>>(row.timeline_json as string, []);
  tl.push({
    event_type: "lifecycle_transition",
    actor,
    message: note ? `${curStatus} -> ${newStatus}: ${sanitizeText(note, 500, "note")}` : `Transitioned ${curStatus} -> ${newStatus}`,
    timestamp: now,
  });

  db.prepare(`UPDATE phase5_incidents SET status = ?, timeline_json = ?, updated_at = ? WHERE id = ?`).run(
    newStatus,
    JSON.stringify(tl),
    now,
    row.id as number,
  );

  const updated = db.prepare("SELECT * FROM phase5_incidents WHERE id = ?").get(row.id as number) as Record<string, unknown>;
  syncFromPhase5Incident(db, updated, actor, "p5_transition");

  recordPhase5Audit(db, {
    actor,
    action: "incident.transition",
    objectType: "p5_incident",
    objectId: incidentUid,
    details: { from: curStatus, to: newStatus },
  });
  auditLog(db, {
    actor,
    action: "incident.transition",
    targetType: "p5_incident",
    targetId: incidentUid,
    details: { from: curStatus, to: newStatus },
  });

  if (eventBus) {
    eventBus.publish(
      {
        event_type: "incident",
        channel: "incident",
        source_module: "phase5_incidents",
        entity_type: "p5_incident",
        entity_id: incidentUid,
        severity: String(updated.severity),
        payload: { action: "transitioned", incident_uid: incidentUid, status: newStatus },
      },
      db,
    );
  }

  return {
    incident_uid: incidentUid,
    status: newStatus,
    timeline: tl,
  };
}
