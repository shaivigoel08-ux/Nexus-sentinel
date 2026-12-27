import { AppHttpError } from "../types.js";
import { sanitizeText, utcNowIso, verifyAnalystToken } from "../utils/security.js";
export function applyConnectionRemediation(db, settings, eventBus, params) {
    verifyAnalystToken(params.approvalToken, settings);
    const actor = sanitizeText(params.actor ?? "soc-analyst", 64, "actor");
    const reason = sanitizeText(params.reason ?? "Analyst-approved simulated remediation", 500, "reason");
    const conn = db
        .prepare(`SELECT c.*, s.code AS source_code, t.code AS target_code
       FROM network_connections c
       JOIN network_nodes s ON c.source_id = s.id
       JOIN network_nodes t ON c.target_id = t.id
       WHERE c.id = ?`)
        .get(params.connectionId);
    if (!conn) {
        throw new AppHttpError(404, "Network connection not found");
    }
    if (params.expectedEnforcementState && conn.enforcement_state !== params.expectedEnforcementState) {
        throw new AppHttpError(409, `Enforcement state mismatch: expected ${params.expectedEnforcementState}, actual ${conn.enforcement_state}`);
    }
    const nextState = params.actionType === "block_connection"
        ? "blocked"
        : params.actionType === "restrict_connection"
            ? "restricted"
            : "unblocked";
    db.prepare("UPDATE network_connections SET enforcement_state = ? WHERE id = ?").run(nextState, conn.id);
    const now = utcNowIso();
    db.prepare(`INSERT INTO audit_logs (timestamp, actor, action, target_type, target_id, outcome, details_json)
     VALUES (?, ?, ?, 'network_connection', ?, 'success', ?)`).run(now, actor, `connection.${params.actionType}`, String(conn.id), JSON.stringify({
        source_code: conn.source_code,
        target_code: conn.target_code,
        previous_state: conn.enforcement_state,
        new_state: nextState,
        reason,
        simulated: true,
    }));
    eventBus.publish({
        event_type: "policy",
        channel: "policy",
        source_module: "remediation",
        entity_type: "network_connection",
        entity_id: String(conn.id),
        severity: nextState === "blocked" ? "HIGH" : "INFO",
        payload: {
            connection_id: conn.id,
            source_code: conn.source_code,
            target_code: conn.target_code,
            enforcement_state: nextState,
            active: Boolean(conn.active),
        },
    }, db);
    return {
        connection_id: conn.id,
        source_code: conn.source_code,
        target_code: conn.target_code,
        action_type: params.actionType,
        previous_enforcement_state: conn.enforcement_state,
        enforcement_state: nextState,
        active: Boolean(conn.active),
        actor,
        reason,
        simulated: true,
        timestamp: now,
    };
}
