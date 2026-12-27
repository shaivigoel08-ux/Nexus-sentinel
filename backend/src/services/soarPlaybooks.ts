import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import type { DomainEventRecord, Severity } from "../types.js";
import { AppHttpError } from "../types.js";
import { parseJsonSafe, sanitizeText, uid, utcNowIso } from "../utils/security.js";
import { recordPhase5Audit } from "./audit.js";
import {
  RESPONSE_CATALOGUE,
  approveAndExecuteResponseAction,
  requestResponseAction,
  rollbackResponseAction,
} from "./responseOrchestrator.js";

export interface PlaybookStepSpec {
  step_order: number;
  action_type: string;
  target_strategy: "source_node" | "destination_node" | "connection" | "observable_ip" | "synthetic_account" | "synthetic_file" | "custom";
  custom_target?: string;
  require_human_approval: boolean;
  rollback_on_failure?: boolean;
  parameters?: Record<string, unknown>;
}

export interface PlaybookConditions {
  min_severity?: Severity;
  min_risk_score?: number;
  categories?: string[];
  rule_uids?: string[];
}

export interface SoarPlaybookRecord {
  id: number;
  playbook_uid: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger_event_type: string;
  conditions: PlaybookConditions;
  steps: PlaybookStepSpec[];
  require_approval: boolean;
  auto_rollback_on_failure: boolean;
  runs_count: number;
  is_builtin: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

const SEV_RANK: Record<Severity, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
const attachedPlaybookBuses = new WeakSet<SharedEventBus>();

const BUILTIN_PLAYBOOKS: Array<
  Omit<SoarPlaybookRecord, "id" | "runs_count" | "is_builtin" | "created_by" | "created_at" | "updated_at">
> = [
  {
    playbook_uid: "PB-RANSOMWARE-CONTAIN",
    name: "Ransomware & Encryption Containment",
    description:
      "Automatically stages file quarantine and full endpoint isolation when high-severity ransomware or resource hijack behavior is detected.",
    enabled: true,
    trigger_event_type: "detection",
    conditions: {
      min_severity: "HIGH",
      min_risk_score: 70,
      categories: ["Abnormal resource utilization", "Ransomware behavior"],
    },
    steps: [
      {
        step_order: 1,
        action_type: "quarantine_file",
        target_strategy: "synthetic_file",
        custom_target: "/tmp/ransomware_stage_sim.bin",
        require_human_approval: true,
      },
      {
        step_order: 2,
        action_type: "isolate_node",
        target_strategy: "source_node",
        require_human_approval: true,
      },
    ],
    require_approval: true,
    auto_rollback_on_failure: true,
  },
  {
    playbook_uid: "PB-EXFIL-EGRESS-BLOCK",
    name: "Data Exfiltration Firewall & Session Kill",
    description:
      "Applies a simulated egress firewall DENY rule and revokes active sessions upon critical unusual data transfer alerts.",
    enabled: true,
    trigger_event_type: "detection",
    conditions: {
      min_severity: "HIGH",
      min_risk_score: 75,
      categories: ["Unusual data transfer"],
    },
    steps: [
      {
        step_order: 1,
        action_type: "apply_firewall_rule",
        target_strategy: "source_node",
        require_human_approval: true,
        parameters: { protocol: "HTTPS", port: 443 },
      },
      {
        step_order: 2,
        action_type: "revoke_session",
        target_strategy: "source_node",
        require_human_approval: true,
      },
    ],
    require_approval: true,
    auto_rollback_on_failure: true,
  },
  {
    playbook_uid: "PB-CRED-ABUSE-RESPONSE",
    name: "Credential Attack Account & Link Mitigation",
    description:
      "Disables targeted synthetic service account and blocks suspicious East-West connections during brute-force or auth anomalies.",
    enabled: true,
    trigger_event_type: "detection",
    conditions: {
      min_severity: "HIGH",
      min_risk_score: 70,
      categories: ["Suspicious authentication activity"],
    },
    steps: [
      {
        step_order: 1,
        action_type: "disable_account",
        target_strategy: "synthetic_account",
        custom_target: "svc-app-synthetic",
        require_human_approval: true,
      },
      {
        step_order: 2,
        action_type: "block_connection",
        target_strategy: "connection",
        require_human_approval: true,
      },
    ],
    require_approval: true,
    auto_rollback_on_failure: true,
  },
  {
    playbook_uid: "PB-AUTO-MONITOR-ELEVATE",
    name: "Automated Low-Impact Telemetry Escalation",
    description:
      "Automatically elevates synthetic telemetry monitoring on suspicious assets without disrupting service availability.",
    enabled: true,
    trigger_event_type: "detection",
    conditions: {
      min_severity: "MEDIUM",
      min_risk_score: 48,
    },
    steps: [
      {
        step_order: 1,
        action_type: "increase_monitoring",
        target_strategy: "source_node",
        require_human_approval: false,
      },
    ],
    require_approval: false,
    auto_rollback_on_failure: true,
  },
];

function formatPlaybookRow(r: Record<string, unknown>): SoarPlaybookRecord {
  return {
    id: Number(r.id),
    playbook_uid: String(r.playbook_uid),
    name: String(r.name),
    description: String(r.description ?? ""),
    enabled: Boolean(r.enabled),
    trigger_event_type: String(r.trigger_event_type),
    conditions: parseJsonSafe<PlaybookConditions>(r.conditions_json as string, {}),
    steps: parseJsonSafe<PlaybookStepSpec[]>(r.steps_json as string, []),
    require_approval: Boolean(r.require_approval),
    auto_rollback_on_failure: Boolean(r.auto_rollback_on_failure),
    runs_count: Number(r.runs_count ?? 0),
    is_builtin: Boolean(r.is_builtin),
    created_by: String(r.created_by ?? "system"),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

export function ensureDefaultPlaybooks(db: SqliteDb): void {
  const existing = new Set(
    (db.prepare("SELECT playbook_uid FROM soar_playbooks").all() as Array<{ playbook_uid: string }>).map((r) => r.playbook_uid),
  );
  const now = utcNowIso();
  const ins = db.prepare(`
    INSERT INTO soar_playbooks
    (playbook_uid, name, description, enabled, trigger_event_type, conditions_json, steps_json,
     require_approval, auto_rollback_on_failure, runs_count, is_builtin, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 'system', ?, ?)
  `);
  for (const pb of BUILTIN_PLAYBOOKS) {
    if (existing.has(pb.playbook_uid)) continue;
    ins.run(
      pb.playbook_uid,
      pb.name,
      pb.description,
      pb.enabled ? 1 : 0,
      pb.trigger_event_type,
      JSON.stringify(pb.conditions),
      JSON.stringify(pb.steps),
      pb.require_approval ? 1 : 0,
      pb.auto_rollback_on_failure ? 1 : 0,
      now,
      now,
    );
    existing.add(pb.playbook_uid);
  }
}

export function listPlaybooks(db: SqliteDb): SoarPlaybookRecord[] {
  ensureDefaultPlaybooks(db);
  return (db.prepare("SELECT * FROM soar_playbooks ORDER BY is_builtin DESC, id ASC").all() as Array<Record<string, unknown>>).map(
    formatPlaybookRow,
  );
}

export function getPlaybook(db: SqliteDb, playbookUid: string): SoarPlaybookRecord {
  const row = db.prepare("SELECT * FROM soar_playbooks WHERE playbook_uid = ?").get(playbookUid) as Record<string, unknown> | undefined;
  if (!row) throw new AppHttpError(404, `SOAR playbook '${playbookUid}' not found`);
  return formatPlaybookRow(row);
}

export function createPlaybook(
  db: SqliteDb,
  body: Record<string, unknown>,
  actor: string,
  eventBus?: SharedEventBus,
): SoarPlaybookRecord {
  const rawUid = String(body.playbook_uid ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
  const pbUid = rawUid || uid("PB-CUSTOM");
  if (db.prepare("SELECT id FROM soar_playbooks WHERE playbook_uid = ?").get(pbUid)) {
    throw new AppHttpError(409, `SOAR playbook already exists: ${pbUid}`);
  }
  const name = sanitizeText(String(body.name ?? "Custom Playbook"), 120, "name");
  const description = sanitizeText(String(body.description ?? "User-defined automated SOAR workflow"), 400, "description");
  const steps = Array.isArray(body.steps) && body.steps.length > 0
    ? (body.steps as PlaybookStepSpec[])
    : [{ step_order: 1, action_type: "increase_monitoring", target_strategy: "source_node", require_human_approval: true }];

  for (const st of steps) {
    if (!RESPONSE_CATALOGUE[st.action_type]) {
      throw new AppHttpError(422, `Playbook contains unsupported action '${st.action_type}'`);
    }
  }
  const now = utcNowIso();
  db.prepare(`
    INSERT INTO soar_playbooks
    (playbook_uid, name, description, enabled, trigger_event_type, conditions_json, steps_json,
     require_approval, auto_rollback_on_failure, runs_count, is_builtin, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
  `).run(
    pbUid,
    name,
    description,
    body.enabled === false ? 0 : 1,
    sanitizeText(String(body.trigger_event_type ?? "detection"), 40, "trigger_event_type"),
    JSON.stringify((body.conditions as PlaybookConditions) ?? { min_severity: "MEDIUM", min_risk_score: 50 }),
    JSON.stringify(steps),
    body.require_approval === false ? 0 : 1,
    body.auto_rollback_on_failure === false ? 0 : 1,
    actor,
    now,
    now,
  );
  const created = getPlaybook(db, pbUid);
  recordPhase5Audit(db, { actor, action: "soar.playbook.created", objectType: "soar_playbook", objectId: pbUid, details: { name } });
  eventBus?.publish({ event_type: "response", channel: "response", source_module: "soar_playbooks", entity_type: "soar_playbook", entity_id: pbUid, payload: { action: "playbook_created", playbook: created } }, db);
  return created;
}

export function updatePlaybook(
  db: SqliteDb,
  playbookUid: string,
  patch: Record<string, unknown>,
  actor: string,
  eventBus?: SharedEventBus,
): SoarPlaybookRecord {
  const existing = getPlaybook(db, playbookUid);
  const now = utcNowIso();
  const nextSteps = Array.isArray(patch.steps) ? (patch.steps as PlaybookStepSpec[]) : existing.steps;
  for (const st of nextSteps) {
    if (!RESPONSE_CATALOGUE[st.action_type]) {
      throw new AppHttpError(422, `Playbook contains unsupported action '${st.action_type}'`);
    }
  }

  db.prepare(`
    UPDATE soar_playbooks
    SET name = ?, description = ?, enabled = ?, trigger_event_type = ?, conditions_json = ?,
        steps_json = ?, require_approval = ?, auto_rollback_on_failure = ?, updated_at = ?
    WHERE playbook_uid = ?
  `).run(
    patch.name !== undefined ? sanitizeText(String(patch.name), 120, "name") : existing.name,
    patch.description !== undefined ? sanitizeText(String(patch.description), 400, "description") : existing.description,
    patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
    patch.trigger_event_type !== undefined ? String(patch.trigger_event_type) : existing.trigger_event_type,
    JSON.stringify(typeof patch.conditions === "object" && patch.conditions ? { ...existing.conditions, ...(patch.conditions as PlaybookConditions) } : existing.conditions),
    JSON.stringify(nextSteps),
    patch.require_approval !== undefined ? (patch.require_approval ? 1 : 0) : existing.require_approval ? 1 : 0,
    patch.auto_rollback_on_failure !== undefined ? (patch.auto_rollback_on_failure ? 1 : 0) : existing.auto_rollback_on_failure ? 1 : 0,
    now,
    playbookUid,
  );
  const updated = getPlaybook(db, playbookUid);
  recordPhase5Audit(db, { actor, action: "soar.playbook.updated", objectType: "soar_playbook", objectId: playbookUid, details: { enabled: updated.enabled, require_approval: updated.require_approval } });
  eventBus?.publish({ event_type: "response", channel: "response", source_module: "soar_playbooks", entity_type: "soar_playbook", entity_id: playbookUid, payload: { action: "playbook_updated", playbook: updated } }, db);
  return updated;
}

export function deletePlaybook(db: SqliteDb, playbookUid: string, actor: string) {
  const existing = getPlaybook(db, playbookUid);
  if (existing.is_builtin) {
    throw new AppHttpError(400, "Built-in SOAR playbooks cannot be deleted; disable them instead.");
  }
  db.prepare("DELETE FROM soar_playbooks WHERE playbook_uid = ?").run(playbookUid);
  recordPhase5Audit(db, { actor, action: "soar.playbook.deleted", objectType: "soar_playbook", objectId: playbookUid });
  return { deleted: true, playbook_uid: playbookUid };
}

function resolveStepTarget(
  step: PlaybookStepSpec,
  ctx: { sourceCode: string; destinationCode?: string | null; targetOverride?: string | null; detectionUid?: string | null },
): string {
  if (ctx.targetOverride && step.step_order === 1) return ctx.targetOverride;
  switch (step.target_strategy) {
    case "destination_node":
      return ctx.destinationCode || ctx.sourceCode;
    case "connection":
      return ctx.destinationCode ? `${ctx.sourceCode}->${ctx.destinationCode}` : ctx.sourceCode;
    case "synthetic_account":
      return step.custom_target || `svc-${ctx.sourceCode.toLowerCase()}`;
    case "synthetic_file":
      return step.custom_target || `/tmp/${ctx.detectionUid ?? "payload"}_sim.bin`;
    case "custom":
    case "observable_ip":
      return step.custom_target || ctx.sourceCode;
    case "source_node":
    default:
      return ctx.sourceCode;
  }
}

export function executePlaybook(
  db: SqliteDb,
  playbookUid: string,
  opts: {
    incidentId: number;
    actor: string;
    triggerEventUid?: string | null;
    detectionUid?: string | null;
    targetOverride?: string | null;
    eventBus?: SharedEventBus;
  },
) {
  const pb = getPlaybook(db, playbookUid);
  const p5Inc = db
    .prepare(
      `SELECT p.*, n.code AS node_code
       FROM phase5_incidents p
       LEFT JOIN network_nodes n ON p.source_node_id = n.id
       WHERE p.id = ? OR p.legacy_incident_id = ? LIMIT 1`,
    )
    .get(opts.incidentId, opts.incidentId) as Record<string, unknown> | undefined;
  if (!p5Inc) throw new AppHttpError(404, `Incident id=${opts.incidentId} not found`);

  const runUid = uid("PB-RUN");
  const now = utcNowIso();
  const sourceCode = String(p5Inc.node_code ?? "NS-SRV-003");
  const detRow = opts.detectionUid
    ? (db.prepare("SELECT d.*, dn.code AS dest_code FROM threat_detections d LEFT JOIN network_nodes dn ON d.destination_node_id = dn.id WHERE d.detection_uid = ?").get(opts.detectionUid) as Record<string, unknown> | undefined)
    : undefined;
  const destCode = detRow?.dest_code ? String(detRow.dest_code) : null;

  const executionUids: string[] = [];
  const stepResults: Array<Record<string, unknown>> = [];
  let hasPending = false;
  let hasFailure = false;

  for (const step of pb.steps) {
    const resolvedTarget = resolveStepTarget(step, {
      sourceCode,
      destinationCode: destCode,
      targetOverride: opts.targetOverride,
      detectionUid: opts.detectionUid,
    });
    const idemKey = `pb-${runUid}-s${step.step_order}-${step.action_type}`;

    try {
      const reqRes = requestResponseAction(
        db,
        {
          incident_id: Number(p5Inc.id),
          action_type: step.action_type,
          target_ref: resolvedTarget,
          idempotency_key: idemKey,
          parameters: { ...(step.parameters ?? {}), node_code: sourceCode },
          playbook_run_uid: runUid,
        },
        opts.actor,
        opts.eventBus,
      );
      executionUids.push(reqRes.execution.execution_uid);

      const catSpec = RESPONSE_CATALOGUE[step.action_type];
      const needsHumanApproval = pb.require_approval || step.require_human_approval || (catSpec?.requires_approval ?? true);

      if (!needsHumanApproval) {
        const execOut = approveAndExecuteResponseAction(
          db,
          reqRes.execution.execution_uid,
          opts.actor,
          { reason: `Automated playbook '${pb.name}' step ${step.step_order}` },
          opts.eventBus,
        );
        if (execOut.status === "FAILED") hasFailure = true;
        stepResults.push({
          step_order: step.step_order,
          action_type: step.action_type,
          target: resolvedTarget,
          execution_uid: execOut.execution_uid,
          status: execOut.status,
          automated: true,
        });
      } else {
        hasPending = true;
        stepResults.push({
          step_order: step.step_order,
          action_type: step.action_type,
          target: resolvedTarget,
          execution_uid: reqRes.execution.execution_uid,
          status: "PENDING_APPROVAL",
          automated: false,
        });
      }
    } catch (err) {
      hasFailure = true;
      stepResults.push({
        step_order: step.step_order,
        action_type: step.action_type,
        target: resolvedTarget,
        status: "FAILED",
        error: err instanceof Error ? err.message : "Step failed validation",
      });
    }
  }

  let runStatus = hasFailure ? "PARTIAL_FAILURE" : hasPending ? "AWAITING_APPROVAL" : "COMPLETED";
  if (hasFailure && pb.auto_rollback_on_failure) {
    for (const exeUid of [...executionUids].reverse()) {
      const row = db.prepare("SELECT status FROM phase5_response_executions WHERE execution_uid = ?").get(exeUid) as { status: string } | undefined;
      if (row?.status === "SIMULATED_EXECUTED") {
        rollbackResponseAction(db, exeUid, "soar-auto-rollback", `Auto-rollback triggered after playbook failure in ${runUid}`, opts.eventBus);
      }
    }
    runStatus = "ROLLED_BACK";
  }

  db.prepare(`
    INSERT INTO soar_playbook_runs
    (run_uid, playbook_uid, playbook_name, trigger_event_uid, incident_id, detection_uid, target_node_code,
     status, step_results_json, execution_uids_json, started_at, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    runUid,
    pb.playbook_uid,
    pb.name,
    opts.triggerEventUid ?? null,
    Number(p5Inc.id),
    opts.detectionUid ?? null,
    sourceCode,
    runStatus,
    JSON.stringify(stepResults),
    JSON.stringify(executionUids),
    now,
    runStatus === "COMPLETED" || runStatus === "ROLLED_BACK" ? utcNowIso() : null,
  );

  db.prepare("UPDATE soar_playbooks SET runs_count = runs_count + 1, updated_at = ? WHERE playbook_uid = ?").run(
    now,
    pb.playbook_uid,
  );
  recordPhase5Audit(db, {
    actor: opts.actor,
    action: "soar.playbook.triggered",
    objectType: "soar_playbook_run",
    objectId: runUid,
    details: { playbook_uid: pb.playbook_uid, status: runStatus, execution_uids: executionUids },
  });

  opts.eventBus?.publish(
    {
      event_type: "response",
      channel: "response",
      source_module: "soar_playbooks",
      entity_type: "soar_playbook_run",
      entity_id: runUid,
      severity: hasFailure ? "HIGH" : "INFO",
      payload: {
        action: "playbook_run",
        run_uid: runUid,
        playbook_uid: pb.playbook_uid,
        status: runStatus,
        execution_uids: executionUids,
      },
    },
    db,
  );

  return formatPlaybookRunRow(
    db.prepare("SELECT * FROM soar_playbook_runs WHERE run_uid = ?").get(runUid) as Record<string, unknown>,
  );
}

export function rollbackPlaybookRun(
  db: SqliteDb,
  runUid: string,
  actor: string,
  reason?: string,
  eventBus?: SharedEventBus,
) {
  const row = db.prepare("SELECT * FROM soar_playbook_runs WHERE run_uid = ?").get(runUid) as Record<string, unknown> | undefined;
  if (!row) throw new AppHttpError(404, `Playbook run '${runUid}' not found`);
  const exeUids = parseJsonSafe<string[]>(row.execution_uids_json as string, []);
  const rolledBack: string[] = [];

  for (const exeUid of [...exeUids].reverse()) {
    const exe = db.prepare("SELECT status FROM phase5_response_executions WHERE execution_uid = ?").get(exeUid) as { status: string } | undefined;
    if (exe?.status === "SIMULATED_EXECUTED") {
      rollbackResponseAction(db, exeUid, actor, reason ?? `Playbook run ${runUid} rollback`, eventBus);
      rolledBack.push(exeUid);
    }
  }
  const now = utcNowIso();
  db.prepare("UPDATE soar_playbook_runs SET status = 'ROLLED_BACK', completed_at = ? WHERE run_uid = ?").run(now, runUid);
  recordPhase5Audit(db, {
    actor,
    action: "soar.playbook_run.rolled_back",
    objectType: "soar_playbook_run",
    objectId: runUid,
    details: { rolled_back_executions: rolledBack },
  });
  return {
    ...formatPlaybookRunRow(db.prepare("SELECT * FROM soar_playbook_runs WHERE run_uid = ?").get(runUid) as Record<string, unknown>),
    rolled_back_executions: rolledBack,
  };
}

export function formatPlaybookRunRow(r: Record<string, unknown>) {
  return {
    id: Number(r.id),
    run_uid: String(r.run_uid),
    playbook_uid: String(r.playbook_uid),
    playbook_name: String(r.playbook_name),
    trigger_event_uid: r.trigger_event_uid ? String(r.trigger_event_uid) : null,
    incident_id: r.incident_id ? Number(r.incident_id) : null,
    detection_uid: r.detection_uid ? String(r.detection_uid) : null,
    target_node_code: r.target_node_code ? String(r.target_node_code) : null,
    status: String(r.status),
    step_results: parseJsonSafe<Array<Record<string, unknown>>>(r.step_results_json as string, []),
    execution_uids: parseJsonSafe<string[]>(r.execution_uids_json as string, []),
    started_at: String(r.started_at),
    completed_at: r.completed_at ? String(r.completed_at) : null,
  };
}

export function listPlaybookRuns(db: SqliteDb, limit = 30) {
  const rows = db
    .prepare("SELECT * FROM soar_playbook_runs ORDER BY id DESC LIMIT ?")
    .all(Math.max(1, Math.min(limit, 100))) as Array<Record<string, unknown>>;
  return rows.map(formatPlaybookRunRow);
}

export function listSandboxControls(db: SqliteDb, statusFilter?: string) {
  const where = statusFilter ? "WHERE c.status = ?" : "";
  const params = statusFilter ? [statusFilter.toUpperCase()] : [];
  const rows = db
    .prepare(
      `SELECT c.*, n.code AS node_code
       FROM soar_sandbox_controls c
       LEFT JOIN network_nodes n ON c.node_id = n.id
       ${where} ORDER BY c.id DESC LIMIT 100`,
    )
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    control_uid: String(r.control_uid),
    execution_uid: String(r.execution_uid),
    control_type: String(r.control_type),
    target_ref: String(r.target_ref),
    node_code: r.node_code ? String(r.node_code) : null,
    status: String(r.status),
    details: parseJsonSafe<Record<string, unknown>>(r.details_json as string, {}),
    created_at: String(r.created_at),
    rolled_back_at: r.rolled_back_at ? String(r.rolled_back_at) : null,
  }));
}

export function attachSoarPlaybooksToEventBus(db: SqliteDb, eventBus: SharedEventBus): void {
  if (attachedPlaybookBuses.has(eventBus)) return;
  attachedPlaybookBuses.add(eventBus);
  ensureDefaultPlaybooks(db);

  eventBus.subscribe((record: DomainEventRecord) => {
    if (record.event_type !== "detection") return;
    if (record.payload?.action !== "created") return;

    const detUid = String(record.payload.detection_uid ?? record.entity_id ?? "");
    const incidentId = Number(record.payload.incident_id ?? 0);
    const sev = (String(record.payload.severity ?? "MEDIUM").toUpperCase()) as Severity;
    const riskScore = Number(record.payload.risk_score ?? 50);
    const category = String(record.payload.threat_category ?? "");

    if (!incidentId) return;

    const playbooks = listPlaybooks(db).filter((p) => p.enabled && p.trigger_event_type === "detection");
    for (const pb of playbooks) {
      const cond = pb.conditions;
      if (cond.min_severity && SEV_RANK[sev] < SEV_RANK[cond.min_severity]) continue;
      if (cond.min_risk_score !== undefined && riskScore < cond.min_risk_score) continue;
      if (cond.categories && cond.categories.length > 0) {
        const matchesCat = cond.categories.some((c) => category.toLowerCase().includes(c.toLowerCase()));
        if (!matchesCat) continue;
      }

      // Avoid duplicating identical playbook execution for the same incident while open/awaiting
      const dup = db
        .prepare("SELECT id FROM soar_playbook_runs WHERE playbook_uid = ? AND incident_id = ? AND status IN ('AWAITING_APPROVAL', 'COMPLETED')")
        .get(pb.playbook_uid, incidentId);
      if (dup) continue;

      try {
        executePlaybook(db, pb.playbook_uid, {
          incidentId,
          actor: pb.require_approval ? "soar-trigger" : "soar-playbook-engine",
          triggerEventUid: record.event_uid,
          detectionUid: detUid,
          eventBus,
        });
      } catch {
        // Playbook match failures are isolated and never block main detection flow
      }
    }
  });
}
