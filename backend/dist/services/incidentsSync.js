import { AppHttpError } from "../types.js";
import { parseJsonSafe, sanitizeText, uid, utcNowIso } from "../utils/security.js";
import { recalculateAssetRisk } from "../twin/assets.js";
import { auditLog, recordPhase5Audit } from "./audit.js";
export const LEGACY_TO_P5_STATUS = {
    open: "NEW",
    investigating: "INVESTIGATING",
    contained: "CONTAINED",
    recovered: "RESOLVED",
    dismissed: "CLOSED",
};
export const P5_TO_LEGACY_STATUS = {
    NEW: "open",
    TRIAGED: "open",
    INVESTIGATING: "investigating",
    CONTAINMENT_PENDING: "investigating",
    CONTAINED: "contained",
    RECOVERY: "contained",
    RESOLVED: "recovered",
    CLOSED: "dismissed",
};
export const ALLOWED_TRANSITIONS = {
    NEW: ["TRIAGED", "INVESTIGATING", "CLOSED"],
    TRIAGED: ["INVESTIGATING", "CONTAINMENT_PENDING", "RESOLVED", "CLOSED"],
    INVESTIGATING: ["CONTAINMENT_PENDING", "RESOLVED", "CLOSED"],
    CONTAINMENT_PENDING: ["CONTAINED", "INVESTIGATING", "RESOLVED"],
    CONTAINED: ["RECOVERY", "RESOLVED"],
    RECOVERY: ["RESOLVED", "CONTAINED"],
    RESOLVED: ["CLOSED", "INVESTIGATING"],
    CLOSED: [],
};
export function severityToPriority(severity) {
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
export function updateAssetThreatPosture(db, nodeId, severity, indicatorTag) {
    const node = db
        .prepare("SELECT status, compromise_indicators_json FROM network_nodes WHERE id = ?")
        .get(nodeId);
    if (!node)
        return "healthy";
    const indicators = parseJsonSafe(node.compromise_indicators_json, []);
    if (indicatorTag && !indicators.includes(indicatorTag)) {
        indicators.push(indicatorTag);
    }
    const bounded = indicators.slice(-12);
    let nextStatus = node.status;
    if (node.status !== "isolated" && node.status !== "quarantined") {
        if (severity === "CRITICAL" || severity === "HIGH" || bounded.length >= 2) {
            nextStatus = "compromised";
        }
        else if (node.status === "healthy" || node.status === "recovering") {
            nextStatus = "suspicious";
        }
    }
    db.prepare(`UPDATE network_nodes SET status = ?, compromise_indicators_json = ?, updated_at = ? WHERE id = ?`).run(nextStatus, JSON.stringify(bounded), utcNowIso(), nodeId);
    recalculateAssetRisk(db, nodeId);
    return nextStatus;
}
export function ensureLinkedPhase5Incident(db, legacyIncidentId, opts) {
    const leg = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(legacyIncidentId);
    if (!leg)
        throw new AppHttpError(404, "Security incident not found");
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
    db.prepare(`INSERT INTO phase5_incidents
     (incident_uid, dedupe_key, title, description, severity, priority, risk_score, status,
      source_node_id, legacy_incident_id, campaign_uid, simulation_session_id, evidence_json, notes_json, timeline_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?)`).run(p5Uid, `leg-${legacyIncidentId}`, String(leg.title), `Unified incident linked from ML detection (${leg.incident_uid}).`, sev, priority, Number(leg.risk_score ?? 60), p5Status, leg.node_id, legacyIncidentId, opts?.campaignUid ?? leg.campaign_uid ?? null, leg.simulation_session_id, JSON.stringify(timeline), now, now);
    db.prepare("UPDATE security_incidents SET p5_incident_uid = ? WHERE id = ?").run(p5Uid, legacyIncidentId);
    return p5Uid;
}
export function syncFromLegacyIncident(db, legacyIncidentId, actor, eventName) {
    const leg = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(legacyIncidentId);
    if (!leg)
        return;
    const p5Uid = ensureLinkedPhase5Incident(db, legacyIncidentId, { actor });
    const p5 = db.prepare("SELECT * FROM phase5_incidents WHERE incident_uid = ?").get(p5Uid);
    if (!p5)
        return;
    const mappedStatus = LEGACY_TO_P5_STATUS[String(leg.status)] ?? String(p5.status);
    const tl = parseJsonSafe(p5.timeline_json, []);
    tl.push({
        event_type: eventName,
        actor,
        message: `Synchronized from Phase 1 incident ${leg.incident_uid} (${leg.status}).`,
        timestamp: utcNowIso(),
    });
    db.prepare(`UPDATE phase5_incidents SET status = ?, risk_score = ?, timeline_json = ?, updated_at = ? WHERE id = ?`).run(mappedStatus, Number(leg.risk_score ?? p5.risk_score), JSON.stringify(tl), utcNowIso(), p5.id);
}
export function syncFromPhase5Incident(db, p5Row, actor, eventName) {
    const legId = p5Row.legacy_incident_id;
    if (!legId)
        return;
    const leg = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(legId);
    if (!leg)
        return;
    const p5Status = String(p5Row.status);
    const mappedLegacy = P5_TO_LEGACY_STATUS[p5Status] ?? String(leg.status);
    const tl = parseJsonSafe(leg.timeline_json, []);
    tl.push({
        timestamp: utcNowIso(),
        event: eventName,
        actor,
        detail: `Synchronized from Phase 5 incident ${p5Row.incident_uid} (${p5Status}).`,
    });
    const closedAt = mappedLegacy === "recovered" || mappedLegacy === "dismissed" ? utcNowIso() : null;
    db.prepare(`UPDATE security_incidents SET status = ?, timeline_json = ?, updated_at = ?, closed_at = COALESCE(closed_at, ?) WHERE id = ?`).run(mappedLegacy, JSON.stringify(tl), utcNowIso(), closedAt, legId);
    if (mappedLegacy === "recovered" || mappedLegacy === "dismissed") {
        recalculateAssetRisk(db, Number(leg.node_id));
    }
}
export function transitionPhase5Incident(db, incidentUid, newStatus, actor, note, eventBus) {
    const row = db.prepare("SELECT * FROM phase5_incidents WHERE incident_uid = ?").get(incidentUid);
    if (!row)
        throw new AppHttpError(404, `Incident '${incidentUid}' not found`);
    const curStatus = String(row.status);
    const allowed = ALLOWED_TRANSITIONS[curStatus] ?? [];
    if (!allowed.includes(newStatus)) {
        throw new AppHttpError(409, `Transition ${curStatus} -> ${newStatus} is not allowed. Allowed: ${allowed.join(", ") || "none"}`);
    }
    const now = utcNowIso();
    const tl = parseJsonSafe(row.timeline_json, []);
    tl.push({
        event_type: "lifecycle_transition",
        actor,
        message: note ? `${curStatus} -> ${newStatus}: ${sanitizeText(note, 500, "note")}` : `Transitioned ${curStatus} -> ${newStatus}`,
        timestamp: now,
    });
    db.prepare(`UPDATE phase5_incidents SET status = ?, timeline_json = ?, updated_at = ? WHERE id = ?`).run(newStatus, JSON.stringify(tl), now, row.id);
    const updated = db.prepare("SELECT * FROM phase5_incidents WHERE id = ?").get(row.id);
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
        eventBus.publish({
            event_type: "incident",
            channel: "incident",
            source_module: "phase5_incidents",
            entity_type: "p5_incident",
            entity_id: incidentUid,
            severity: String(updated.severity),
            payload: { action: "transitioned", incident_uid: incidentUid, status: newStatus },
        }, db);
    }
    return {
        incident_uid: incidentUid,
        status: newStatus,
        timeline: tl,
    };
}
