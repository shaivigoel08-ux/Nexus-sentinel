import type { Settings } from "../config.js";
import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import { applyAssetContainment, recalculateAssetRisk, restoreAssetConnectivity } from "../twin/assets.js";
import { AppHttpError } from "../types.js";
import { parseJsonSafe, sanitizeText, uid, utcNowIso, verifyAnalystToken } from "../utils/security.js";
import { auditLog, recordPhase5Audit } from "./audit.js";
import { syncFromLegacyIncident, syncFromPhase5Incident } from "./incidentsSync.js";

export interface ActionCatalogueEntry {
  label: string;
  risk_level: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  requires_approval: boolean;
  target_hint: string;
  description: string;
  consequences: string;
  simulated_only: boolean;
}

export const RESPONSE_CATALOGUE: Record<string, ActionCatalogueEntry> = {
  isolate_node: {
    label: "Isolate Endpoint / Asset",
    risk_level: "HIGH",
    requires_approval: true,
    target_hint: "Asset code (e.g. NS-EPT-001)",
    description: "Disconnect synthetic asset from active simulated fabric edges and update linked alerts/incidents.",
    consequences: "Halts lateral spread immediately; active service links across asset remain blocked until restore/rollback.",
    simulated_only: true,
  },
  block_connection: {
    label: "Block Simulated Connection",
    risk_level: "HIGH",
    requires_approval: true,
    target_hint: "Pair SRC->DST, node code, or connection ID",
    description: "Disable matching simulated network links and enforce block policy state in the Digital Twin.",
    consequences: "Drops simulated East-West sessions along targeted network edges; reversible via rollback.",
    simulated_only: true,
  },
  disable_account: {
    label: "Disable Compromised Account",
    risk_level: "HIGH",
    requires_approval: true,
    target_hint: "Synthetic account (e.g. svc-deploy or j.miller)",
    description: "Lock targeted synthetic identity account in SOAR sandbox controls and annotate host compromise posture.",
    consequences: "Revokes synthetic service/user authentication privileges within sandbox without affecting external IAM.",
    simulated_only: true,
  },
  quarantine_file: {
    label: "Quarantine Synthetic File",
    risk_level: "HIGH",
    requires_approval: true,
    target_hint: "File path or SHA-256 hash (e.g. /tmp/payload_sim.bin)",
    description: "Quarantine suspicious synthetic binary/artifact and place hosting endpoint under quarantine state.",
    consequences: "Secures simulated payload artifact and isolates hosting asset until analyst review.",
    simulated_only: true,
  },
  apply_firewall_rule: {
    label: "Apply Simulated Firewall Rule",
    risk_level: "MEDIUM",
    requires_approval: true,
    target_hint: "IP, CIDR, or Node Code (e.g. 198.51.100.42)",
    description: "Insert a simulated DENY firewall/segmentation rule blocking suspicious ingress or egress destinations.",
    consequences: "Creates an active SOAR-FW segmentation DENY entry affecting matching simulated flows.",
    simulated_only: true,
  },
  revoke_session: {
    label: "Revoke Simulated Session",
    risk_level: "MEDIUM",
    requires_approval: true,
    target_hint: "Session token/ID or Node Code (e.g. SES-ADMIN-04)",
    description: "Invalidate active simulated token/session and elevate host telemetry monitoring.",
    consequences: "Terminates simulated active session immediately and sets telemetry monitoring to elevated.",
    simulated_only: true,
  },
  restore_asset: {
    label: "Restore Asset to Healthy State",
    risk_level: "HIGH",
    requires_approval: true,
    target_hint: "Asset code (e.g. NS-SRV-003)",
    description: "Restore isolated/quarantined asset connectivity, clear compromise flags, and resolve linked alerts/incidents.",
    consequences: "Re-enables Digital Twin links and closes active incident lifecycle once stability is verified.",
    simulated_only: true,
  },
  quarantine_asset: {
    label: "Quarantine Twin Asset",
    risk_level: "HIGH",
    requires_approval: true,
    target_hint: "Asset code (e.g. NS-CLD-001)",
    description: "Place synthetic asset under strict Digital Twin forensic quarantine lock.",
    consequences: "Engages quarantine shield, blocks active connections, and prioritizes high-visibility audit tracking.",
    simulated_only: true,
  },
  increase_monitoring: {
    label: "Elevate Asset Monitoring",
    risk_level: "LOW",
    requires_approval: false,
    target_hint: "Asset code (e.g. NS-GW-001)",
    description: "Elevate synthetic telemetry sampling rate on target asset.",
    consequences: "Zero service disruption; increases forensic telemetry visibility on target host.",
    simulated_only: true,
  },
  block_ioc: {
    label: "Block Threat Indicator",
    risk_level: "MEDIUM",
    requires_approval: true,
    target_hint: "IOC value or UID (e.g. 198.51.100.42)",
    description: "Apply simulated perimeter sinkhole/block tag to matching active threat indicator.",
    consequences: "Flags future matching synthetic flows with containment sinkhole tag.",
    simulated_only: true,
  },
  denylist_ioc: {
    label: "Denylist Threat Indicator",
    risk_level: "MEDIUM",
    requires_approval: true,
    target_hint: "IOC value or UID",
    description: "Add normalized indicator to simulated workspace perimeter denylist.",
    consequences: "Flags indicator on simulated ingress/egress checkpoints.",
    simulated_only: true,
  },
};

export interface TimelineStep {
  step: string;
  status: "completed" | "pending" | "failed" | "rolled_back";
  timestamp: string;
  actor: string;
  detail: string;
}

export interface StateDiffEntry {
  target: string;
  field: string;
  before: unknown;
  after: unknown;
}

interface TargetValidationResult {
  valid: boolean;
  error?: string;
  node?: Record<string, unknown>;
  connections?: Array<Record<string, unknown>>;
  indicator?: Record<string, unknown>;
  normalizedTarget: string;
}

function resolveNodeByRef(db: SqliteDb, ref: string | undefined | null): Record<string, unknown> | undefined {
  if (!ref) return undefined;
  return db
    .prepare("SELECT * FROM network_nodes WHERE code = ? OR synthetic_ip = ? LIMIT 1")
    .get(ref, ref) as Record<string, unknown> | undefined;
}

export function validateActionTarget(
  db: SqliteDb,
  actionType: string,
  targetRef: string,
  p5Inc: Record<string, unknown>,
  parameters: Record<string, unknown> = {},
): TargetValidationResult {
  const cleanTarget = targetRef.trim();
  if (!cleanTarget) {
    return { valid: false, error: "Target reference cannot be empty.", normalizedTarget: "" };
  }

  const fallbackNode = p5Inc.source_node_id
    ? (db.prepare("SELECT * FROM network_nodes WHERE id = ?").get(p5Inc.source_node_id as number) as Record<string, unknown> | undefined)
    : undefined;

  switch (actionType) {
    case "isolate_node":
    case "quarantine_asset":
    case "restore_asset":
    case "increase_monitoring": {
      const node = resolveNodeByRef(db, cleanTarget);
      if (!node) {
        return {
          valid: false,
          error: `Validation failed: synthetic asset '${cleanTarget}' does not exist in Digital Twin registry.`,
          normalizedTarget: cleanTarget,
        };
      }
      return { valid: true, node, normalizedTarget: String(node.code) };
    }
    case "block_connection": {
      let connections: Array<Record<string, unknown>> = [];
      if (/^\d+$/.test(cleanTarget)) {
        const c = db.prepare("SELECT * FROM network_connections WHERE id = ?").get(Number(cleanTarget)) as Record<string, unknown> | undefined;
        if (c) connections = [c];
      } else if (cleanTarget.includes("->")) {
        const [srcCode, dstCode] = cleanTarget.split("->").map((s) => s.trim());
        const src = resolveNodeByRef(db, srcCode);
        const dst = resolveNodeByRef(db, dstCode);
        if (src && dst) {
          connections = db
            .prepare(
              "SELECT * FROM network_connections WHERE (source_id = ? AND target_id = ?) OR (source_id = ? AND target_id = ?)",
            )
            .all(src.id as number, dst.id as number, dst.id as number, src.id as number) as Array<Record<string, unknown>>;
        }
      } else {
        const node = resolveNodeByRef(db, cleanTarget) ?? fallbackNode;
        if (node) {
          connections = db
            .prepare("SELECT * FROM network_connections WHERE (source_id = ? OR target_id = ?) AND active = 1 LIMIT 10")
            .all(node.id as number, node.id as number) as Array<Record<string, unknown>>;
        }
      }
      if (connections.length === 0) {
        return {
          valid: false,
          error: `Validation failed: no matching simulated network connection found for '${cleanTarget}'.`,
          normalizedTarget: cleanTarget,
        };
      }
      return { valid: true, connections, node: fallbackNode, normalizedTarget: cleanTarget };
    }
    case "disable_account": {
      if (!/^[a-zA-Z0-9._:@\\/-]{2,120}$/.test(cleanTarget)) {
        return {
          valid: false,
          error: `Validation failed: synthetic account identifier '${cleanTarget}' format is invalid.`,
          normalizedTarget: cleanTarget,
        };
      }
      const hostNode = resolveNodeByRef(db, parameters.node_code ? String(parameters.node_code) : undefined) ?? fallbackNode;
      return { valid: true, node: hostNode, normalizedTarget: cleanTarget };
    }
    case "quarantine_file": {
      if (cleanTarget.length < 3) {
        return {
          valid: false,
          error: `Validation failed: file path or hash '${cleanTarget}' is too short.`,
          normalizedTarget: cleanTarget,
        };
      }
      const hostNode = resolveNodeByRef(db, parameters.node_code ? String(parameters.node_code) : undefined) ?? fallbackNode;
      if (!hostNode) {
        return {
          valid: false,
          error: `Validation failed: no valid target asset associated with file quarantine '${cleanTarget}'.`,
          normalizedTarget: cleanTarget,
        };
      }
      return { valid: true, node: hostNode, normalizedTarget: cleanTarget };
    }
    case "apply_firewall_rule": {
      const node = resolveNodeByRef(db, cleanTarget) ?? fallbackNode;
      const isIpOrCidr = /^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?$/.test(cleanTarget);
      if (!node && !isIpOrCidr && cleanTarget.length < 3) {
        return {
          valid: false,
          error: `Validation failed: firewall target '${cleanTarget}' must be a valid synthetic IP, CIDR, or asset code.`,
          normalizedTarget: cleanTarget,
        };
      }
      return { valid: true, node, normalizedTarget: cleanTarget };
    }
    case "revoke_session": {
      if (cleanTarget.length < 2) {
        return {
          valid: false,
          error: `Validation failed: session identifier '${cleanTarget}' is invalid.`,
          normalizedTarget: cleanTarget,
        };
      }
      const node = resolveNodeByRef(db, parameters.node_code ? String(parameters.node_code) : cleanTarget) ?? fallbackNode;
      return { valid: true, node, normalizedTarget: cleanTarget };
    }
    case "block_ioc":
    case "denylist_ioc": {
      const ind = db
        .prepare("SELECT * FROM threat_indicators WHERE normalized_value = ? OR indicator_uid = ?")
        .get(cleanTarget.toLowerCase(), cleanTarget) as Record<string, unknown> | undefined;
      if (!ind && cleanTarget.length < 3) {
        return {
          valid: false,
          error: `Validation failed: observable indicator '${cleanTarget}' is invalid.`,
          normalizedTarget: cleanTarget,
        };
      }
      return { valid: true, indicator: ind, node: fallbackNode, normalizedTarget: cleanTarget };
    }
    default:
      return { valid: false, error: `Unsupported action type '${actionType}'.`, normalizedTarget: cleanTarget };
  }
}

function updateRelatedAlertsAndIncidents(
  db: SqliteDb,
  opts: {
    actionType: string;
    executionUid: string;
    actor: string;
    p5Inc: Record<string, unknown>;
    nodeId?: number;
    resolveAll?: boolean;
  },
): string[] {
  const { actionType, executionUid, actor, p5Inc, nodeId, resolveAll = false } = opts;
  const now = utcNowIso();
  const touchedAlerts: string[] = [];

  const targetNodeId = nodeId ?? (p5Inc.source_node_id ? Number(p5Inc.source_node_id) : undefined);
  const legIncId = p5Inc.legacy_incident_id ? Number(p5Inc.legacy_incident_id) : undefined;

  if (targetNodeId || legIncId) {
    const alerts = db
      .prepare(
        `SELECT id, detection_uid, alert_status
         FROM threat_detections
         WHERE (incident_id = ? OR node_id = ?) AND COALESCE(alert_status, 'open') IN ('open', 'acknowledged', 'investigating')`,
      )
      .all(legIncId ?? -1, targetNodeId ?? -1) as Array<{ id: number; detection_uid: string; alert_status: string }>;

    const nextAlertStatus = resolveAll
      ? "resolved"
      : actionType === "increase_monitoring"
        ? null
        : "investigating";

    const updWithStatus = db.prepare(
      `UPDATE threat_detections
       SET alert_status = ?, acknowledged_by = COALESCE(acknowledged_by, ?), acknowledged_at = COALESCE(acknowledged_at, ?),
           acknowledgement_note = ?
       WHERE id = ?`,
    );
    const updNoteOnly = db.prepare(`UPDATE threat_detections SET acknowledgement_note = ? WHERE id = ?`);

    for (const al of alerts) {
      const note = `Updated via SOAR action ${executionUid} (${actionType}).`;
      if (nextAlertStatus) {
        updWithStatus.run(nextAlertStatus, actor, now, note, al.id);
      } else {
        updNoteOnly.run(note, al.id);
      }
      touchedAlerts.push(al.detection_uid);
    }
  }

  // Update linked incident lifecycle & timeline
  const p5Timeline = parseJsonSafe<Array<Record<string, unknown>>>(p5Inc.timeline_json as string, []);
  let nextP5Status = String(p5Inc.status);

  if (resolveAll) {
    nextP5Status = "RESOLVED";
  } else if (actionType === "isolate_node" || actionType === "quarantine_asset" || actionType === "quarantine_file") {
    if (nextP5Status !== "RESOLVED" && nextP5Status !== "CLOSED") {
      nextP5Status = "CONTAINED";
    }
  } else if (nextP5Status === "NEW" || nextP5Status === "TRIAGED") {
    nextP5Status = "INVESTIGATING";
  }

  p5Timeline.push({
    event_type: `soar_${actionType}`,
    actor,
    message: `SOAR action ${executionUid} (${actionType}) verified against sandbox state.`,
    timestamp: now,
  });

  db.prepare("UPDATE phase5_incidents SET status = ?, timeline_json = ?, updated_at = ? WHERE id = ?").run(
    nextP5Status,
    JSON.stringify(p5Timeline.slice(-30)),
    now,
    p5Inc.id as number,
  );
  const refreshedP5 = db.prepare("SELECT * FROM phase5_incidents WHERE id = ?").get(p5Inc.id as number) as Record<string, unknown>;
  syncFromPhase5Incident(db, refreshedP5, actor, `soar_${actionType}`);

  return touchedAlerts;
}

export function requestResponseAction(
  db: SqliteDb,
  payload: {
    incident_id: number;
    action_type: string;
    target_ref: string;
    idempotency_key: string;
    parameters?: Record<string, unknown>;
    playbook_run_uid?: string | null;
  },
  actor: string,
  eventBus?: SharedEventBus,
) {
  const spec = RESPONSE_CATALOGUE[payload.action_type];
  if (!spec) {
    throw new AppHttpError(422, `Unsupported action_type '${payload.action_type}'`);
  }
  const inc = db.prepare("SELECT * FROM phase5_incidents WHERE id = ?").get(payload.incident_id) as
    | Record<string, unknown>
    | undefined;
  if (!inc) throw new AppHttpError(404, `Phase 5 incident id=${payload.incident_id} not found`);

  const dup = db
    .prepare("SELECT * FROM phase5_response_executions WHERE idempotency_key = ?")
    .get(payload.idempotency_key) as Record<string, unknown> | undefined;
  if (dup) {
    return { created: false, execution: formatExecution(dup) };
  }

  const parameters = payload.parameters ?? {};
  const validation = validateActionTarget(db, payload.action_type, String(payload.target_ref ?? ""), inc, parameters);
  if (!validation.valid) {
    throw new AppHttpError(422, validation.error ?? "Invalid defensive action target");
  }

  const exeUid = uid("P5-RSP");
  const now = utcNowIso();
  const targetRef = sanitizeText(validation.normalizedTarget, 256, "target_ref");
  const riskLevel = spec.risk_level;

  const initTimeline: TimelineStep[] = [
    {
      step: "target_validated",
      status: "completed",
      timestamp: now,
      actor,
      detail: `Target '${targetRef}' validated for simulated '${payload.action_type}' (${riskLevel} risk).`,
    },
    {
      step: "approval_gate",
      status: "pending",
      timestamp: now,
      actor: "soar_policy",
      detail: spec.requires_approval
        ? `Awaiting human analyst approval before mutating sandbox state.`
        : `Low-impact action eligible for automated playbook approval.`,
    },
  ];

  db.prepare(
    `INSERT INTO phase5_response_executions
     (execution_uid, idempotency_key, incident_id, action_type, risk_level, target_ref, parameters_json,
      status, simulated, requires_approval, validation_status, requested_by, timeline_json, playbook_run_uid, requested_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', 1, ?, 'validated', ?, ?, ?, ?)`,
  ).run(
    exeUid,
    payload.idempotency_key,
    payload.incident_id,
    payload.action_type,
    riskLevel,
    targetRef,
    JSON.stringify(parameters),
    spec.requires_approval ? 1 : 0,
    actor,
    JSON.stringify(initTimeline),
    payload.playbook_run_uid ?? null,
    now,
  );

  recordPhase5Audit(db, {
    actor,
    action: `response.${payload.action_type}.requested`,
    objectType: "p5_response_execution",
    objectId: exeUid,
    details: { incident_uid: inc.incident_uid, target_ref: targetRef, risk_level: riskLevel, simulated: true },
  });

  if (eventBus) {
    eventBus.publish(
      {
        event_type: "response",
        channel: "response",
        source_module: "soar_orchestrator",
        entity_type: "p5_response_execution",
        entity_id: exeUid,
        severity: riskLevel,
        payload: {
          action: "requested",
          execution_uid: exeUid,
          action_type: payload.action_type,
          target_ref: targetRef,
          status: "PENDING_APPROVAL",
          requires_approval: spec.requires_approval,
        },
      },
      db,
    );
  }

  const createdRow = db.prepare("SELECT * FROM phase5_response_executions WHERE execution_uid = ?").get(exeUid) as Record<string, unknown>;
  return { created: true, execution: formatExecution(createdRow) };
}

export function approveAndExecuteResponseAction(
  db: SqliteDb,
  executionUid: string,
  actor: string,
  opts?: { reason?: string; simulateFailure?: boolean },
  eventBus?: SharedEventBus,
) {
  const exe = db.prepare("SELECT * FROM phase5_response_executions WHERE execution_uid = ?").get(executionUid) as
    | Record<string, unknown>
    | undefined;
  if (!exe) throw new AppHttpError(404, `Response execution '${executionUid}' not found`);
  if (exe.status !== "PENDING_APPROVAL") {
    throw new AppHttpError(409, `Execution '${executionUid}' is '${exe.status}', expected PENDING_APPROVAL`);
  }

  const p5Inc = db.prepare("SELECT * FROM phase5_incidents WHERE id = ?").get(exe.incident_id as number) as Record<string, unknown>;
  const now = utcNowIso();
  const actionType = String(exe.action_type);
  const targetRef = String(exe.target_ref);
  const parameters = parseJsonSafe<Record<string, unknown>>(exe.parameters_json as string, {});
  const timeline = parseJsonSafe<TimelineStep[]>(exe.timeline_json as string, []);

  // Re-check permissions for automated vs human actors on high-impact actions
  if (Boolean(exe.requires_approval) && actor === "soar_auto_unapproved") {
    throw new AppHttpError(403, `Permission denied: high-impact action '${actionType}' requires human analyst approval.`);
  }

  const approvalIdx = timeline.findIndex((s) => s.step === "approval_gate");
  if (approvalIdx >= 0) {
    timeline[approvalIdx] = {
      step: "approval_gate",
      status: "completed",
      timestamp: now,
      actor,
      detail: opts?.reason ? `Approved by ${actor}: ${opts.reason}` : `Approved by ${actor}.`,
    };
  } else {
    timeline.push({
      step: "approval_gate",
      status: "completed",
      timestamp: now,
      actor,
      detail: `Approved by ${actor}.`,
    });
  }

  // Re-validate live target state inside simulation engine before attempting execution
  const validation = validateActionTarget(db, actionType, targetRef, p5Inc, parameters);
  if (!validation.valid || opts?.simulateFailure) {
    const errMsg = opts?.simulateFailure
      ? "Simulated execution adapter fault triggered — no sandbox mutation performed."
      : validation.error ?? "Target validation failed prior to execution.";

    timeline.push({
      step: "sandbox_execution",
      status: "failed",
      timestamp: now,
      actor: "simulation_engine",
      detail: errMsg,
    });

    db.prepare(
      `UPDATE phase5_response_executions
       SET status = 'FAILED', approved_by = ?, timeline_json = ?, error_message = ?, outcome_message = ?, decided_at = ?
       WHERE id = ?`,
    ).run(actor, JSON.stringify(timeline), errMsg, errMsg, now, exe.id as number);

    recordPhase5Audit(db, {
      actor,
      action: `response.${actionType}.failed`,
      objectType: "p5_response_execution",
      objectId: executionUid,
      outcome: "failed",
      details: { target_ref: targetRef, error: errMsg, simulated: true },
    });

    eventBus?.publish(
      {
        event_type: "response",
        channel: "response",
        source_module: "soar_orchestrator",
        entity_type: "p5_response_execution",
        entity_id: executionUid,
        severity: "HIGH",
        payload: { action: "failed", execution_uid: executionUid, action_type: actionType, target_ref: targetRef, status: "FAILED", error: errMsg },
      },
      db,
    );

    const updated = db.prepare("SELECT * FROM phase5_response_executions WHERE id = ?").get(exe.id as number) as Record<string, unknown>;
    return formatExecution(updated);
  }

  const beforeState: Record<string, unknown> = { target_ref: targetRef, simulated: true };
  const afterState: Record<string, unknown> = { target_ref: targetRef, applied_action: actionType, simulated: true };
  const stateDiff: StateDiffEntry[] = [];
  const node = validation.node as { id: number; code: string; zone?: string; status: string; monitoring_level: string; risk_score: number; compromise_indicators_json: string } | undefined;
  let verified = false;
  let touchedAlerts: string[] = [];

  if (actionType === "isolate_node" || actionType === "quarantine_asset") {
    if (node) {
      beforeState.node_id = node.id;
      beforeState.node_status = node.status;
      beforeState.risk_score = node.risk_score;
      const targetStatus = actionType === "quarantine_asset" ? "quarantined" : "isolated";
      const res = applyAssetContainment(db, node.id, targetStatus);
      const verifyRow = db.prepare("SELECT status, risk_score FROM network_nodes WHERE id = ?").get(node.id) as { status: string; risk_score: number };
      verified = verifyRow.status === targetStatus;
      afterState.node_id = node.id;
      afterState.node_status = verifyRow.status;
      afterState.risk_score = verifyRow.risk_score;
      afterState.disabled_connection_ids = res.disabledConnectionIds;
      afterState.connections_disabled = res.disabledConnectionIds.length;
      stateDiff.push(
        { target: node.code, field: "status", before: node.status, after: verifyRow.status },
        { target: node.code, field: "active_links_disabled", before: 0, after: res.disabledConnectionIds.length },
      );
      touchedAlerts = updateRelatedAlertsAndIncidents(db, { actionType, executionUid, actor, p5Inc, nodeId: node.id });
    }
  } else if (actionType === "block_connection") {
    const conns = validation.connections ?? [];
    const prevStates: Array<{ id: number; active: number; enforcement_state: string }> = [];
    const blockedIds: number[] = [];
    const upd = db.prepare("UPDATE network_connections SET active = 0, enforcement_state = 'blocked' WHERE id = ?");
    for (const c of conns) {
      prevStates.push({ id: Number(c.id), active: Number(c.active), enforcement_state: String(c.enforcement_state ?? "unblocked") });
      upd.run(Number(c.id));
      blockedIds.push(Number(c.id));
    }
    const verifyCount = (db.prepare(`SELECT COUNT(*) as c FROM network_connections WHERE id IN (${blockedIds.map(() => "?").join(",")}) AND enforcement_state = 'blocked'`).get(...blockedIds) as { c: number }).c;
    verified = verifyCount === blockedIds.length;
    beforeState.connections = prevStates;
    afterState.blocked_connection_ids = blockedIds;
    const ctrlUid = uid("CTL");
    db.prepare(
      `INSERT INTO soar_sandbox_controls (control_uid, execution_uid, control_type, target_ref, node_id, status, details_json, created_at)
       VALUES (?, ?, 'blocked_connection', ?, ?, 'ACTIVE', ?, ?)`,
    ).run(ctrlUid, executionUid, targetRef, node ? node.id : null, JSON.stringify({ blocked_connection_ids: blockedIds }), now);
    afterState.control_uid = ctrlUid;
    stateDiff.push({ target: targetRef, field: "connections_blocked", before: prevStates.map((p) => `${p.id}:${p.enforcement_state}`), after: `${blockedIds.length} blocked` });
    touchedAlerts = updateRelatedAlertsAndIncidents(db, { actionType, executionUid, actor, p5Inc, nodeId: node?.id });
  } else if (actionType === "disable_account" || actionType === "revoke_session") {
    const ctrlType = actionType === "disable_account" ? "disabled_account" : "revoked_session";
    const ctrlUid = uid("CTL");
    db.prepare(
      `INSERT INTO soar_sandbox_controls (control_uid, execution_uid, control_type, target_ref, node_id, status, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
    ).run(ctrlUid, executionUid, ctrlType, targetRef, node ? node.id : null, JSON.stringify({ target_ref: targetRef }), now);

    if (node) {
      beforeState.node_id = node.id;
      beforeState.monitoring_level = node.monitoring_level;
      beforeState.compromise_indicators = parseJsonSafe<string[]>(node.compromise_indicators_json, []);
      const nextIndicators = Array.from(new Set([...(beforeState.compromise_indicators as string[]), `${ctrlType}:${targetRef}`])).slice(-12);
      db.prepare("UPDATE network_nodes SET monitoring_level = 'elevated', compromise_indicators_json = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify(nextIndicators),
        now,
        node.id,
      );
      afterState.node_id = node.id;
      afterState.monitoring_level = "elevated";
      stateDiff.push({ target: node.code, field: "monitoring_level", before: node.monitoring_level, after: "elevated" });
    }
    const checkCtrl = db.prepare("SELECT status FROM soar_sandbox_controls WHERE control_uid = ?").get(ctrlUid) as { status: string } | undefined;
    verified = checkCtrl?.status === "ACTIVE";
    afterState.control_uid = ctrlUid;
    afterState[ctrlType] = targetRef;
    stateDiff.push({ target: targetRef, field: ctrlType, before: "active", after: "enforced_in_sandbox" });
    touchedAlerts = updateRelatedAlertsAndIncidents(db, { actionType, executionUid, actor, p5Inc, nodeId: node?.id });
  } else if (actionType === "quarantine_file") {
    const ctrlUid = uid("CTL");
    db.prepare(
      `INSERT INTO soar_sandbox_controls (control_uid, execution_uid, control_type, target_ref, node_id, status, details_json, created_at)
       VALUES (?, ?, 'quarantined_file', ?, ?, 'ACTIVE', ?, ?)`,
    ).run(ctrlUid, executionUid, targetRef, node ? node.id : null, JSON.stringify({ file_ref: targetRef }), now);
    if (node) {
      beforeState.node_id = node.id;
      beforeState.node_status = node.status;
      beforeState.compromise_indicators = parseJsonSafe<string[]>(node.compromise_indicators_json, []);
      const nextInds = Array.from(new Set([...(beforeState.compromise_indicators as string[]), `quarantined_file:${targetRef}`])).slice(-12);
      db.prepare("UPDATE network_nodes SET compromise_indicators_json = ? WHERE id = ?").run(JSON.stringify(nextInds), node.id);
      const res = applyAssetContainment(db, node.id, "quarantined");
      afterState.node_id = node.id;
      afterState.node_status = res.nodeStatus;
      afterState.disabled_connection_ids = res.disabledConnectionIds;
      stateDiff.push({ target: node.code, field: "status", before: node.status, after: "quarantined" });
    }
    const checkCtrl = db.prepare("SELECT status FROM soar_sandbox_controls WHERE control_uid = ?").get(ctrlUid) as { status: string } | undefined;
    verified = checkCtrl?.status === "ACTIVE";
    afterState.control_uid = ctrlUid;
    afterState.quarantined_file = targetRef;
    stateDiff.push({ target: targetRef, field: "file_state", before: "present", after: "quarantined" });
    touchedAlerts = updateRelatedAlertsAndIncidents(db, { actionType, executionUid, actor, p5Inc, nodeId: node?.id });
  } else if (actionType === "apply_firewall_rule") {
    const fwUid = `SOAR-FW-${executionUid.slice(-6)}`;
    const targetZone = node ? String(node.zone ?? "perimeter") : "perimeter";
    const srcZoneRow = db.prepare("SELECT id FROM network_zones WHERE code = 'perimeter' LIMIT 1").get() as { id: number } | undefined;
    const dstZoneRow = db.prepare("SELECT id FROM network_zones WHERE code = ? LIMIT 1").get(targetZone) as { id: number } | undefined;
    if (srcZoneRow && dstZoneRow) {
      db.prepare(
        `INSERT INTO segmentation_policies
         (rule_uid, name, source_zone_id, target_zone_id, action, allowed_protocols_json, allowed_ports_json, min_trust_level, priority, enabled, description)
         VALUES (?, ?, ?, ?, 'deny', ?, ?, 'strict', 1, 1, ?)`,
      ).run(
        fwUid,
        `SOAR Deny ${targetRef}`,
        srcZoneRow.id,
        dstZoneRow.id,
        JSON.stringify([String(parameters.protocol ?? "ANY")]),
        JSON.stringify(parameters.port ? [Number(parameters.port)] : []),
        `Simulated SOAR firewall rule targeting ${targetRef} (${executionUid})`,
      );
    }
    const ctrlUid = uid("CTL");
    db.prepare(
      `INSERT INTO soar_sandbox_controls (control_uid, execution_uid, control_type, target_ref, node_id, status, details_json, created_at)
       VALUES (?, ?, 'firewall_rule', ?, ?, 'ACTIVE', ?, ?)`,
    ).run(ctrlUid, executionUid, targetRef, node ? node.id : null, JSON.stringify({ firewall_rule_uid: fwUid, target_zone: targetZone }), now);
    const verifyCtrl = db.prepare("SELECT status FROM soar_sandbox_controls WHERE control_uid = ?").get(ctrlUid) as { status: string } | undefined;
    verified = verifyCtrl?.status === "ACTIVE";
    afterState.control_uid = ctrlUid;
    afterState.firewall_rule_uid = fwUid;
    stateDiff.push({ target: targetRef, field: "firewall_policy", before: "none", after: `${fwUid} (DENY)` });
    touchedAlerts = updateRelatedAlertsAndIncidents(db, { actionType, executionUid, actor, p5Inc, nodeId: node?.id });
  } else if (actionType === "restore_asset" && node) {
    beforeState.node_id = node.id;
    beforeState.node_status = node.status;
    beforeState.compromise_indicators = parseJsonSafe<string[]>(node.compromise_indicators_json, []);
    const inactiveIds = (
      db.prepare("SELECT id FROM network_connections WHERE (source_id = ? OR target_id = ?) AND active = 0").all(node.id, node.id) as Array<{ id: number }>
    ).map((r) => r.id);
    beforeState.inactive_connection_ids = inactiveIds;
    const restoredCount = restoreAssetConnectivity(db, node.id, { targetStatus: "healthy" });
    db.prepare("UPDATE network_nodes SET compromise_indicators_json = '[]', monitoring_level = 'standard', updated_at = ? WHERE id = ?").run(
      now,
      node.id,
    );
    const verifyRow = db.prepare("SELECT status FROM network_nodes WHERE id = ?").get(node.id) as { status: string };
    verified = verifyRow.status === "healthy";
    afterState.node_id = node.id;
    afterState.node_status = verifyRow.status;
    afterState.connections_restored = restoredCount;
    stateDiff.push(
      { target: node.code, field: "status", before: node.status, after: verifyRow.status },
      { target: node.code, field: "connections_restored", before: 0, after: restoredCount },
    );
    touchedAlerts = updateRelatedAlertsAndIncidents(db, { actionType, executionUid, actor, p5Inc, nodeId: node.id, resolveAll: true });
  } else if (actionType === "increase_monitoring" && node) {
    beforeState.node_id = node.id;
    beforeState.monitoring_level = node.monitoring_level;
    db.prepare("UPDATE network_nodes SET monitoring_level = 'elevated', updated_at = ? WHERE id = ?").run(now, node.id);
    const verifyRow = db.prepare("SELECT monitoring_level FROM network_nodes WHERE id = ?").get(node.id) as { monitoring_level: string };
    verified = verifyRow.monitoring_level === "elevated";
    afterState.node_id = node.id;
    afterState.monitoring_level = verifyRow.monitoring_level;
    stateDiff.push({ target: node.code, field: "monitoring_level", before: node.monitoring_level, after: verifyRow.monitoring_level });
    touchedAlerts = updateRelatedAlertsAndIncidents(db, { actionType, executionUid, actor, p5Inc, nodeId: node.id });
  } else if (actionType === "block_ioc" || actionType === "denylist_ioc") {
    const ind = validation.indicator as { id: number; indicator_uid: string; tags_json: string } | undefined;
    if (ind) {
      const tags = parseJsonSafe<string[]>(ind.tags_json, []);
      beforeState.indicator_uid = ind.indicator_uid;
      beforeState.tags = tags;
      const nextTags = Array.from(new Set([...tags, `response:${actionType}`]));
      db.prepare("UPDATE threat_indicators SET tags_json = ? WHERE id = ?").run(JSON.stringify(nextTags), ind.id);
      afterState.indicator_uid = ind.indicator_uid;
      afterState.tags = nextTags;
      verified = true;
      stateDiff.push({ target: ind.indicator_uid, field: "tags", before: tags, after: nextTags });
    } else {
      const ctrlUid = uid("CTL");
      db.prepare(
        `INSERT INTO soar_sandbox_controls (control_uid, execution_uid, control_type, target_ref, status, details_json, created_at)
         VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`,
      ).run(ctrlUid, executionUid, actionType, targetRef, JSON.stringify({ observable: targetRef }), now);
      verified = true;
      afterState.control_uid = ctrlUid;
      stateDiff.push({ target: targetRef, field: actionType, before: "unlisted", after: "blocked_in_sandbox" });
    }
    touchedAlerts = updateRelatedAlertsAndIncidents(db, { actionType, executionUid, actor, p5Inc, nodeId: node?.id });
  }

  if (!verified) {
    const errMsg = `Simulation verification check failed after executing '${actionType}' on '${targetRef}'.`;
    timeline.push({ step: "sandbox_execution", status: "failed", timestamp: now, actor: "simulation_engine", detail: errMsg });
    db.prepare(
      `UPDATE phase5_response_executions SET status = 'FAILED', approved_by = ?, timeline_json = ?, error_message = ?, outcome_message = ?, decided_at = ? WHERE id = ?`,
    ).run(actor, JSON.stringify(timeline), errMsg, errMsg, now, exe.id as number);
    const failedRow = db.prepare("SELECT * FROM phase5_response_executions WHERE id = ?").get(exe.id as number) as Record<string, unknown>;
    return formatExecution(failedRow);
  }

  timeline.push(
    {
      step: "sandbox_execution",
      status: "completed",
      timestamp: now,
      actor: "simulation_engine",
      detail: `Verified sandbox mutation (${stateDiff.map((d) => `${d.field}: ${String(d.before)} -> ${String(d.after)}`).join("; ")}).`,
    },
    {
      step: "alerts_and_incidents_synced",
      status: "completed",
      timestamp: now,
      actor: "soar_orchestrator",
      detail:
        touchedAlerts.length > 0
          ? `Updated ${touchedAlerts.length} alert(s) (${touchedAlerts.join(", ")}) and synchronized incident ${p5Inc.incident_uid}.`
          : `Synchronized incident ${p5Inc.incident_uid}.`,
    },
  );

  const outcomeMsg = opts?.reason
    ? `Simulated ${actionType} verified on ${targetRef}: ${sanitizeText(opts.reason, 400, "reason")}`
    : `Simulated ${actionType} verified on ${targetRef}. No real external systems affected.`;

  db.prepare(
    `UPDATE phase5_response_executions
     SET status = 'SIMULATED_EXECUTED', approved_by = ?, before_state_json = ?, after_state_json = ?,
         state_diff_json = ?, timeline_json = ?, related_alert_uids_json = ?, outcome_message = ?, decided_at = ?, executed_at = ?
     WHERE id = ?`,
  ).run(
    actor,
    JSON.stringify(beforeState),
    JSON.stringify(afterState),
    JSON.stringify(stateDiff),
    JSON.stringify(timeline),
    JSON.stringify(touchedAlerts),
    outcomeMsg,
    now,
    now,
    exe.id as number,
  );

  recordPhase5Audit(db, {
    actor,
    action: `response.${actionType}.executed`,
    objectType: "p5_response_execution",
    objectId: executionUid,
    details: { target_ref: targetRef, state_diff: stateDiff, alerts_updated: touchedAlerts, simulated: true },
  });
  auditLog(db, {
    actor,
    action: `soar.${actionType}`,
    targetType: "sandbox_target",
    targetId: targetRef,
    details: { execution_uid: executionUid, state_diff: stateDiff },
  });

  if (eventBus) {
    eventBus.publish(
      {
        event_type: "response",
        channel: "response",
        source_module: "soar_orchestrator",
        entity_type: "p5_response_execution",
        entity_id: executionUid,
        severity: String(exe.risk_level),
        payload: {
          action: "executed",
          execution_uid: executionUid,
          action_type: actionType,
          target_ref: targetRef,
          status: "SIMULATED_EXECUTED",
          state_diff: stateDiff,
        },
      },
      db,
    );
    if (node) {
      const nRow = db.prepare("SELECT status, risk_score, monitoring_level FROM network_nodes WHERE id = ?").get(node.id) as Record<string, unknown>;
      eventBus.publish(
        {
          event_type: "node",
          channel: "node",
          source_module: "soar_orchestrator",
          entity_type: "network_node",
          entity_id: node.code,
          payload: { node_id: node.id, code: node.code, ...nRow },
        },
        db,
      );
    }
    if (actionType === "apply_firewall_rule" || actionType === "block_connection") {
      eventBus.publish(
        {
          event_type: "policy",
          channel: "policy",
          source_module: "soar_orchestrator",
          entity_type: "firewall_control",
          entity_id: executionUid,
          severity: String(exe.risk_level),
          payload: { target_ref: targetRef, action_type: actionType, after_state: afterState },
        },
        db,
      );
    }
  }

  const finalRow = db.prepare("SELECT * FROM phase5_response_executions WHERE id = ?").get(exe.id as number) as Record<string, unknown>;
  return formatExecution(finalRow);
}

export function rejectResponseAction(db: SqliteDb, executionUid: string, actor: string, reason?: string, eventBus?: SharedEventBus) {
  const exe = db.prepare("SELECT * FROM phase5_response_executions WHERE execution_uid = ?").get(executionUid) as Record<string, unknown> | undefined;
  if (!exe) throw new AppHttpError(404, `Response execution '${executionUid}' not found`);
  if (exe.status !== "PENDING_APPROVAL") throw new AppHttpError(409, `Execution '${executionUid}' cannot be rejected from state ${exe.status}`);

  const now = utcNowIso();
  const cleanReason = reason ? sanitizeText(reason, 400, "reason") : "Rejected by analyst";
  const timeline = parseJsonSafe<TimelineStep[]>(exe.timeline_json as string, []);
  const gate = timeline.findIndex((t) => t.step === "approval_gate");
  const entry: TimelineStep = { step: "approval_gate", status: "failed", timestamp: now, actor, detail: `Rejected: ${cleanReason}` };
  if (gate >= 0) timeline[gate] = entry;
  else timeline.push(entry);

  db.prepare(
    `UPDATE phase5_response_executions SET status = 'REJECTED', rejected_by = ?, rejection_reason = ?, timeline_json = ?, decided_at = ?, outcome_message = ? WHERE id = ?`,
  ).run(actor, cleanReason, JSON.stringify(timeline), now, cleanReason, exe.id as number);

  recordPhase5Audit(db, {
    actor,
    action: "response.rejected",
    objectType: "p5_response_execution",
    objectId: executionUid,
    outcome: "rejected",
    details: { reason: cleanReason },
  });
  eventBus?.publish(
    {
      event_type: "response",
      channel: "response",
      source_module: "soar_orchestrator",
      entity_type: "p5_response_execution",
      entity_id: executionUid,
      payload: { action: "rejected", execution_uid: executionUid, status: "REJECTED" },
    },
    db,
  );
  const updated = db.prepare("SELECT * FROM phase5_response_executions WHERE id = ?").get(exe.id as number) as Record<string, unknown>;
  return formatExecution(updated);
}

export function rollbackResponseAction(db: SqliteDb, executionUid: string, actor: string, reason?: string, eventBus?: SharedEventBus) {
  const exe = db.prepare("SELECT * FROM phase5_response_executions WHERE execution_uid = ?").get(executionUid) as Record<string, unknown> | undefined;
  if (!exe) throw new AppHttpError(404, `Response execution '${executionUid}' not found`);
  if (exe.status !== "SIMULATED_EXECUTED") throw new AppHttpError(409, `Execution '${executionUid}' cannot be rolled back from state ${exe.status}`);

  const beforeState = parseJsonSafe<Record<string, unknown>>(exe.before_state_json as string, {});
  const afterState = parseJsonSafe<Record<string, unknown>>(exe.after_state_json as string, {});
  const timeline = parseJsonSafe<TimelineStep[]>(exe.timeline_json as string, []);
  const actionType = String(exe.action_type);
  const targetRef = String(exe.target_ref);
  const now = utcNowIso();

  if (actionType === "isolate_node" || actionType === "quarantine_asset" || actionType === "quarantine_file") {
    const nodeId = beforeState.node_id as number | undefined;
    if (nodeId) {
      const prevStatus = (beforeState.node_status as string) || "healthy";
      const disabledIds = Array.isArray(afterState.disabled_connection_ids) ? (afterState.disabled_connection_ids as number[]) : undefined;
      restoreAssetConnectivity(db, nodeId, { connectionIds: disabledIds, targetStatus: prevStatus as "healthy" });
      if (Array.isArray(beforeState.compromise_indicators)) {
        db.prepare("UPDATE network_nodes SET compromise_indicators_json = ? WHERE id = ?").run(
          JSON.stringify(beforeState.compromise_indicators),
          nodeId,
        );
      }
    }
  } else if (actionType === "block_connection") {
    const prevConns = Array.isArray(beforeState.connections)
      ? (beforeState.connections as Array<{ id: number; active: number; enforcement_state: string }>)
      : [];
    const upd = db.prepare("UPDATE network_connections SET active = ?, enforcement_state = ? WHERE id = ?");
    for (const pc of prevConns) upd.run(pc.active, pc.enforcement_state, pc.id);
  } else if (actionType === "apply_firewall_rule" && afterState.firewall_rule_uid) {
    db.prepare("DELETE FROM segmentation_policies WHERE rule_uid = ?").run(String(afterState.firewall_rule_uid));
  } else if (actionType === "restore_asset" && beforeState.node_id) {
    const nodeId = Number(beforeState.node_id);
    const prevStatus = String(beforeState.node_status ?? "isolated");
    db.prepare("UPDATE network_nodes SET status = ?, compromise_indicators_json = ?, updated_at = ? WHERE id = ?").run(
      prevStatus,
      JSON.stringify(beforeState.compromise_indicators ?? []),
      now,
      nodeId,
    );
    const inact = Array.isArray(beforeState.inactive_connection_ids) ? (beforeState.inactive_connection_ids as number[]) : [];
    const blockUpd = db.prepare("UPDATE network_connections SET active = 0, enforcement_state = 'blocked' WHERE id = ?");
    for (const cid of inact) blockUpd.run(cid);
    recalculateAssetRisk(db, nodeId);
  } else if (actionType === "increase_monitoring" || actionType === "disable_account" || actionType === "revoke_session") {
    const nodeId = beforeState.node_id as number | undefined;
    if (nodeId) {
      db.prepare("UPDATE network_nodes SET monitoring_level = ?, compromise_indicators_json = ?, updated_at = ? WHERE id = ?").run(
        String(beforeState.monitoring_level ?? "standard"),
        JSON.stringify(beforeState.compromise_indicators ?? []),
        now,
        nodeId,
      );
    }
  } else if ((actionType === "block_ioc" || actionType === "denylist_ioc") && beforeState.indicator_uid) {
    const prevTags = Array.isArray(beforeState.tags) ? beforeState.tags : [];
    db.prepare("UPDATE threat_indicators SET tags_json = ? WHERE indicator_uid = ?").run(
      JSON.stringify(prevTags),
      String(beforeState.indicator_uid),
    );
  }

  if (afterState.control_uid) {
    db.prepare("UPDATE soar_sandbox_controls SET status = 'ROLLED_BACK', rolled_back_at = ? WHERE control_uid = ?").run(
      now,
      String(afterState.control_uid),
    );
  }

  const msg = reason ? `Rolled back: ${sanitizeText(reason, 400, "reason")}` : "Rolled back simulated defensive action.";
  timeline.push({ step: "rolled_back", status: "rolled_back", timestamp: now, actor, detail: msg });

  db.prepare(`UPDATE phase5_response_executions SET status = 'ROLLED_BACK', timeline_json = ?, rolled_back_at = ?, outcome_message = ? WHERE id = ?`).run(
    JSON.stringify(timeline),
    now,
    msg,
    exe.id as number,
  );
  recordPhase5Audit(db, {
    actor,
    action: `response.${actionType}.rolled_back`,
    objectType: "p5_response_execution",
    objectId: executionUid,
    details: { target_ref: targetRef, restored_state: beforeState },
  });
  eventBus?.publish(
    {
      event_type: "response",
      channel: "response",
      source_module: "soar_orchestrator",
      entity_type: "p5_response_execution",
      entity_id: executionUid,
      payload: { action: "rolled_back", execution_uid: executionUid, target_ref: targetRef, status: "ROLLED_BACK" },
    },
    db,
  );
  const updated = db.prepare("SELECT * FROM phase5_response_executions WHERE id = ?").get(exe.id as number) as Record<string, unknown>;
  return formatExecution(updated);
}

// Legacy /api/v1/response/* handlers mirrored into Phase 5 tables cleanly
export function approveLegacyContainment(
  db: SqliteDb,
  settings: Settings,
  params: { incidentId: number; approvalToken?: string | null; actor?: string; note?: string | null },
  eventBus?: SharedEventBus,
  emitEvents = true,
) {
  const actor = verifyAnalystToken(params.approvalToken, settings);
  const inc = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(params.incidentId) as Record<string, unknown> | undefined;
  if (!inc) throw new AppHttpError(404, "Incident not found");
  if (inc.status === "recovered" || inc.status === "dismissed") {
    throw new AppHttpError(409, `Incident ${inc.incident_uid} is already closed (${inc.status})`);
  }

  const node = db.prepare("SELECT * FROM network_nodes WHERE id = ?").get(inc.node_id as number) as Record<string, unknown>;
  const contRes = applyAssetContainment(db, Number(node.id), "isolated");
  const now = utcNowIso();
  const cleanNote = params.note ? sanitizeText(params.note, 500, "note") : "Analyst-approved simulated node isolation.";

  const tl = parseJsonSafe<Array<Record<string, unknown>>>(inc.timeline_json as string, []);
  tl.push({ timestamp: now, event: "containment_approved", actor, detail: `${node.code} isolated: ${cleanNote}` });

  db.prepare(`UPDATE security_incidents SET status = 'contained', analyst_decision = ?, timeline_json = ?, updated_at = ? WHERE id = ?`).run(
    cleanNote,
    JSON.stringify(tl),
    now,
    params.incidentId,
  );
  db.prepare(`UPDATE ai_recommendations SET approval_status = 'approved' WHERE incident_id = ?`).run(params.incidentId);

  const actInfo = db
    .prepare(
      `INSERT INTO response_actions (incident_id, action_type, status, actor, approval_note, requested_at, executed_at, details_json)
       VALUES (?, 'isolate_node', 'executed', ?, ?, ?, ?, ?)`,
    )
    .run(params.incidentId, actor, cleanNote, now, now, JSON.stringify({ disabled_connection_ids: contRes.disabledConnectionIds, simulated: true }));

  syncFromLegacyIncident(db, params.incidentId, actor, "containment_approved");
  auditLog(db, { actor, action: "response.approve_containment", targetType: "security_incident", targetId: String(inc.incident_uid), details: { node_code: node.code } });

  if (emitEvents && eventBus) {
    eventBus.publish({
      event_type: "node",
      channel: "node",
      source_module: "legacy_response",
      entity_type: "network_node",
      entity_id: String(node.code),
      severity: "HIGH",
      payload: { node_id: node.id, code: node.code, status: "isolated" },
    }, db);
    eventBus.publish({
      event_type: "response",
      channel: "response",
      source_module: "legacy_response",
      entity_type: "security_incident",
      entity_id: String(inc.incident_uid),
      severity: "HIGH",
      payload: { incident_id: params.incidentId, action_type: "isolate_node", status: "executed" },
    }, db);
  }

  const actionRow = db.prepare("SELECT * FROM response_actions WHERE id = ?").get(Number(actInfo.lastInsertRowid)) as Record<string, unknown>;
  return {
    message: `Simulated isolation executed for ${node.code}. Links suspended cleanly.`,
    action: formatLegacyAction(actionRow),
    incident_id: params.incidentId,
    incident_status: "contained",
    node_code: String(node.code),
    node_status: "isolated",
    simulated: true,
  };
}

export function rejectLegacyContainment(
  db: SqliteDb,
  settings: Settings,
  params: { incidentId: number; approvalToken?: string | null; actor?: string; reason?: string | null },
  eventBus?: SharedEventBus,
) {
  const actor = verifyAnalystToken(params.approvalToken, settings);
  const inc = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(params.incidentId) as Record<string, unknown> | undefined;
  if (!inc) throw new AppHttpError(404, "Incident not found");

  const now = utcNowIso();
  const reason = params.reason ? sanitizeText(params.reason, 500, "reason") : "Containment rejected after review";
  const tl = parseJsonSafe<Array<Record<string, unknown>>>(inc.timeline_json as string, []);
  tl.push({ timestamp: now, event: "containment_rejected", actor, detail: reason });

  db.prepare(`UPDATE security_incidents SET status = 'dismissed', analyst_decision = ?, timeline_json = ?, updated_at = ?, closed_at = ? WHERE id = ?`).run(
    reason,
    JSON.stringify(tl),
    now,
    now,
    params.incidentId,
  );
  db.prepare(`UPDATE ai_recommendations SET approval_status = 'rejected' WHERE incident_id = ?`).run(params.incidentId);

  const actInfo = db
    .prepare(
      `INSERT INTO response_actions (incident_id, action_type, status, actor, approval_note, requested_at, executed_at, details_json)
       VALUES (?, 'reject_containment', 'rejected', ?, ?, ?, ?, '{"simulated":true}')`,
    )
    .run(params.incidentId, actor, reason, now, now);

  syncFromLegacyIncident(db, params.incidentId, actor, "containment_rejected");
  recalculateAssetRisk(db, Number(inc.node_id));

  if (eventBus) {
    eventBus.publish({
      event_type: "response",
      channel: "response",
      source_module: "legacy_response",
      entity_type: "security_incident",
      entity_id: String(inc.incident_uid),
      payload: { incident_id: params.incidentId, action_type: "reject_containment", status: "rejected" },
    }, db);
  }

  const actionRow = db.prepare("SELECT * FROM response_actions WHERE id = ?").get(Number(actInfo.lastInsertRowid)) as Record<string, unknown>;
  return {
    message: `Containment rejected for ${inc.incident_uid}.`,
    action: formatLegacyAction(actionRow),
    incident_id: params.incidentId,
    incident_status: "dismissed",
    simulated: true,
  };
}

export function recoverLegacyNode(
  db: SqliteDb,
  settings: Settings,
  params: { incidentId: number; approvalToken?: string | null; actor?: string; note?: string | null },
  eventBus?: SharedEventBus,
  emitEvents = true,
) {
  const actor = verifyAnalystToken(params.approvalToken, settings);
  const inc = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(params.incidentId) as Record<string, unknown> | undefined;
  if (!inc) throw new AppHttpError(404, "Incident not found");

  const node = db.prepare("SELECT * FROM network_nodes WHERE id = ?").get(inc.node_id as number) as Record<string, unknown>;
  restoreAssetConnectivity(db, Number(node.id), { targetStatus: "healthy" });
  const now = utcNowIso();
  const note = params.note ? sanitizeText(params.note, 500, "note") : "Simulated asset connectivity restored.";
  const tl = parseJsonSafe<Array<Record<string, unknown>>>(inc.timeline_json as string, []);
  tl.push({ timestamp: now, event: "node_recovered", actor, detail: `${node.code} recovered: ${note}` });

  db.prepare(`UPDATE security_incidents SET status = 'recovered', timeline_json = ?, updated_at = ?, closed_at = ? WHERE id = ?`).run(
    JSON.stringify(tl),
    now,
    now,
    params.incidentId,
  );
  const actInfo = db
    .prepare(
      `INSERT INTO response_actions (incident_id, action_type, status, actor, approval_note, requested_at, executed_at, details_json)
       VALUES (?, 'recover_node', 'executed', ?, ?, ?, ?, '{"simulated":true}')`,
    )
    .run(params.incidentId, actor, note, now, now);

  syncFromLegacyIncident(db, params.incidentId, actor, "node_recovered");

  if (emitEvents && eventBus) {
    eventBus.publish({
      event_type: "node",
      channel: "node",
      source_module: "legacy_response",
      entity_type: "network_node",
      entity_id: String(node.code),
      payload: { node_id: node.id, code: node.code, status: "healthy" },
    }, db);
  }

  const actionRow = db.prepare("SELECT * FROM response_actions WHERE id = ?").get(Number(actInfo.lastInsertRowid)) as Record<string, unknown>;
  return {
    message: `Simulated recovery completed for ${node.code}.`,
    action: formatLegacyAction(actionRow),
    incident_id: params.incidentId,
    incident_status: "recovered",
    node_code: String(node.code),
    node_status: "healthy",
    simulated: true,
  };
}

export function formatExecution(row: Record<string, unknown>) {
  return {
    execution_uid: String(row.execution_uid),
    incident_id: Number(row.incident_id),
    action_type: String(row.action_type),
    risk_level: String(row.risk_level),
    target_ref: String(row.target_ref),
    status: String(row.status),
    simulated: Boolean(row.simulated),
    requires_approval: row.requires_approval !== undefined ? Boolean(row.requires_approval) : true,
    validation_status: String(row.validation_status ?? "validated"),
    requested_by: String(row.requested_by ?? "soc-analyst"),
    approved_by: row.approved_by ? String(row.approved_by) : null,
    rejected_by: row.rejected_by ? String(row.rejected_by) : null,
    before_state: parseJsonSafe<Record<string, unknown>>(row.before_state_json as string, {}),
    after_state: parseJsonSafe<Record<string, unknown>>(row.after_state_json as string, {}),
    state_diff: parseJsonSafe<StateDiffEntry[]>(row.state_diff_json as string, []),
    timeline: parseJsonSafe<TimelineStep[]>(row.timeline_json as string, []),
    related_alert_uids: parseJsonSafe<string[]>(row.related_alert_uids_json as string, []),
    playbook_run_uid: row.playbook_run_uid ? String(row.playbook_run_uid) : null,
    error_message: row.error_message ? String(row.error_message) : null,
    outcome_message: row.outcome_message ? String(row.outcome_message) : null,
    requested_at: String(row.requested_at),
    decided_at: row.decided_at ? String(row.decided_at) : null,
    executed_at: row.executed_at ? String(row.executed_at) : null,
    rolled_back_at: row.rolled_back_at ? String(row.rolled_back_at) : null,
  };
}

export function formatLegacyAction(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    incident_id: Number(row.incident_id),
    recommendation_id: row.recommendation_id ? Number(row.recommendation_id) : null,
    action_type: String(row.action_type),
    status: String(row.status),
    actor: String(row.actor),
    approval_note: row.approval_note ? String(row.approval_note) : null,
    requested_at: String(row.requested_at),
    executed_at: row.executed_at ? String(row.executed_at) : null,
    details: parseJsonSafe<Record<string, unknown>>(row.details_json as string, {}),
    result: { simulated: true },
  };
}
