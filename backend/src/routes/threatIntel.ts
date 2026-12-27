import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { getPhase5MLAdapter } from "../ml/conditionedMahalanobis.js";
import { auditLog, recordPhase5Audit } from "../services/audit.js";
import { computeEffectivenessMetrics } from "../services/dashboardAndAnalytics.js";
import { transitionPhase5Incident } from "../services/incidentsSync.js";
import { deriveMitreTechniques, investigateLegacyIncident } from "../services/investigation.js";
import {
  RESPONSE_CATALOGUE,
  approveAndExecuteResponseAction,
  formatExecution,
  rejectResponseAction,
  requestResponseAction,
  rollbackResponseAction,
} from "../services/responseOrchestrator.js";
import {
  createPlaybook,
  deletePlaybook,
  executePlaybook,
  listPlaybookRuns,
  listPlaybooks,
  listSandboxControls,
  rollbackPlaybookRun,
  updatePlaybook,
} from "../services/soarPlaybooks.js";
import {
  correlateObservables,
  enrichIndicator,
  formatIndicatorRow,
  ingestIOC,
  normalizeIOCValue,
} from "../services/threatIntel.js";
import { AppHttpError, type IOCType, type Phase5IncidentStatus, type Severity } from "../types.js";
import { paginateMeta, parseJsonSafe, sanitizeText, uid, utcNowIso, verifyAnalystToken } from "../utils/security.js";

export function registerThreatIntelRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, settings, eventBus } = ctx;

  const requireAnalyst = (req: { headers: Record<string, unknown> }) =>
    verifyAnalystToken(req.headers["x-analyst-token"] as string | undefined, settings);

  app.get("/api/v1/threat-intel/sources", async (req) => {
    requireAnalyst(req);
    const rows = db.prepare("SELECT * FROM threat_intel_sources ORDER BY id ASC").all() as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => ({
        id: Number(r.id),
        source_uid: String(r.source_uid),
        name: String(r.name),
        source_type: String(r.source_type),
        reliability_score: Number(r.reliability_score),
        enabled: Boolean(r.enabled),
        metadata: parseJsonSafe<Record<string, unknown>>(r.metadata_json as string, {}),
        created_at: String(r.created_at),
      })),
    };
  });

  app.get("/api/v1/threat-intel/indicators", async (req) => {
    requireAnalyst(req);
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const conds: string[] = [];
    const params: Array<string> = [];
    if (q.ioc_type) { conds.push("ioc_type = ?"); params.push(q.ioc_type); }
    if (q.status) { conds.push("status = ?"); params.push(q.status); }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = (db.prepare(`SELECT COUNT(*) as c FROM threat_indicators ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(`SELECT * FROM threat_indicators ${where} ORDER BY last_seen DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;
    return { items: rows.map(formatIndicatorRow), pagination: paginateMeta(total, page, pageSize) };
  });

  app.get("/api/v1/threat-intel/indicators/lookup", async (req) => {
    requireAnalyst(req);
    const q = req.query as Record<string, string | undefined>;
    if (!q.ioc_type || !q.value) throw new AppHttpError(422, "ioc_type and value are required");
    const norm = normalizeIOCValue(q.ioc_type as IOCType, q.value);
    const row = db
      .prepare("SELECT * FROM threat_indicators WHERE ioc_type = ? AND normalized_value = ?")
      .get(q.ioc_type, norm) as Record<string, unknown> | undefined;
    if (!row) throw new AppHttpError(404, "Indicator not found");
    return formatIndicatorRow(row);
  });

  app.post("/api/v1/threat-intel/indicators", async (req, reply) => {
    const actor = requireAnalyst(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const out = ingestIOC(
      db,
      {
        ioc_type: body.ioc_type as IOCType,
        value: String(body.value ?? ""),
        source_name: body.source_name ? String(body.source_name) : undefined,
        severity: (body.severity as Severity) ?? "HIGH",
        confidence: body.confidence !== undefined ? Number(body.confidence) : 0.85,
        tags: Array.isArray(body.tags) ? (body.tags as string[]) : [],
      },
      actor,
      eventBus,
    );
    return reply.code(201).send(out);
  });

  app.post("/api/v1/threat-intel/indicators/:uid/enrich", async (req) => {
    const actor = requireAnalyst(req);
    const { uid: indUid } = req.params as { uid: string };
    return enrichIndicator(db, indUid, actor);
  });

  app.get("/api/v1/threat-intel/indicators/:uid/enrichments", async (req) => {
    requireAnalyst(req);
    const { uid: indUid } = req.params as { uid: string };
    const ind = db.prepare("SELECT id FROM threat_indicators WHERE indicator_uid = ?").get(indUid) as { id: number } | undefined;
    if (!ind) throw new AppHttpError(404, "Indicator not found");
    const rows = db
      .prepare("SELECT * FROM ioc_enrichments WHERE indicator_id = ? ORDER BY enriched_at DESC")
      .all(ind.id) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => ({
        enrichment_uid: r.enrichment_uid,
        adapter_name: r.adapter_name,
        is_simulated: Boolean(r.is_simulated),
        normalized_confidence: Number(r.normalized_confidence),
        freshness_status: r.freshness_status,
        related_iocs: parseJsonSafe<string[]>(r.related_iocs_json as string, []),
        threat_actors: parseJsonSafe<string[]>(r.threat_actors_json as string, []),
        campaigns: parseJsonSafe<string[]>(r.campaigns_json as string, []),
        summary: r.summary,
        enriched_at: r.enriched_at,
      })),
    };
  });

  app.post("/api/v1/threat-intel/correlate", async (req) => {
    const actor = requireAnalyst(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const items = correlateObservables(
      db,
      {
        telemetryEventId: body.telemetry_event_id ? Number(body.telemetry_event_id) : null,
        detectionId: body.detection_id ? Number(body.detection_id) : null,
        nodeId: body.node_id ? Number(body.node_id) : null,
        sourceIp: body.source_ip ? String(body.source_ip) : null,
        destinationIp: body.destination_ip ? String(body.destination_ip) : null,
        domain: body.domain ? String(body.domain) : null,
        url: body.url ? String(body.url) : null,
        fileHash: body.file_hash ? String(body.file_hash) : null,
        anomalyScore: body.anomaly_score !== undefined ? Number(body.anomaly_score) : null,
      },
      actor,
    );
    return { items };
  });

  app.get("/api/v1/threat-intel/correlations", async (req) => {
    requireAnalyst(req);
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const where = q.match_type ? "WHERE match_type = ?" : "";
    const params = q.match_type ? [q.match_type] : [];
    const total = (db.prepare(`SELECT COUNT(*) as c FROM threat_correlations ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(`SELECT * FROM threat_correlations ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize);
    return { items: rows, pagination: paginateMeta(total, page, pageSize) };
  });

  app.get("/api/v1/threat-intel/incidents", async (req) => {
    requireAnalyst(req);
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 25), 100));
    const conds: string[] = [];
    const params: Array<string> = [];
    if (q.status) { conds.push("status = ?"); params.push(q.status); }
    if (q.severity) { conds.push("severity = ?"); params.push(q.severity.toUpperCase()); }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = (db.prepare(`SELECT COUNT(*) as c FROM phase5_incidents ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(`SELECT * FROM phase5_incidents ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => ({
        id: Number(r.id),
        incident_uid: String(r.incident_uid),
        title: String(r.title),
        severity: String(r.severity),
        priority: String(r.priority),
        risk_score: Number(r.risk_score),
        status: String(r.status),
        assigned_to: r.assigned_to ? String(r.assigned_to) : null,
        created_at: String(r.created_at),
      })),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.get("/api/v1/threat-intel/incidents/:uid", async (req) => {
    requireAnalyst(req);
    const { uid: incUid } = req.params as { uid: string };
    const r = db.prepare("SELECT * FROM phase5_incidents WHERE incident_uid = ?").get(incUid) as Record<string, unknown> | undefined;
    if (!r) throw new AppHttpError(404, "Incident not found");
    return {
      id: Number(r.id),
      incident_uid: String(r.incident_uid),
      title: String(r.title),
      description: String(r.description ?? ""),
      severity: String(r.severity),
      priority: String(r.priority),
      risk_score: Number(r.risk_score),
      status: String(r.status),
      assigned_to: r.assigned_to ? String(r.assigned_to) : null,
      evidence: parseJsonSafe<Array<Record<string, unknown>>>(r.evidence_json as string, []),
      notes: parseJsonSafe<Array<Record<string, unknown>>>(r.notes_json as string, []),
      timeline: parseJsonSafe<Array<Record<string, unknown>>>(r.timeline_json as string, []),
      created_at: String(r.created_at),
    };
  });

  app.post("/api/v1/threat-intel/incidents/:uid/transition", async (req) => {
    const actor = requireAnalyst(req);
    const { uid: incUid } = req.params as { uid: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    return transitionPhase5Incident(
      db,
      incUid,
      String(body.new_status ?? "") as Phase5IncidentStatus,
      actor,
      body.note ? String(body.note) : undefined,
      eventBus,
    );
  });

  app.post("/api/v1/threat-intel/incidents/:uid/assign", async (req) => {
    const actor = requireAnalyst(req);
    const { uid: incUid } = req.params as { uid: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    const assignee = sanitizeText(String(body.assigned_to ?? ""), 128, "assigned_to");
    const row = db.prepare("SELECT id FROM phase5_incidents WHERE incident_uid = ?").get(incUid) as { id: number } | undefined;
    if (!row) throw new AppHttpError(404, "Incident not found");
    db.prepare("UPDATE phase5_incidents SET assigned_to = ?, updated_at = ? WHERE id = ?").run(assignee, utcNowIso(), row.id);
    recordPhase5Audit(db, { actor, action: "incident.assigned", objectType: "p5_incident", objectId: incUid, details: { assigned_to: assignee } });
    return { incident_uid: incUid, assigned_to: assignee };
  });

  app.post("/api/v1/threat-intel/incidents/:uid/notes", async (req) => {
    const actor = requireAnalyst(req);
    const { uid: incUid } = req.params as { uid: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    const note = sanitizeText(String(body.note ?? ""), 1000, "note");
    const row = db.prepare("SELECT id, notes_json FROM phase5_incidents WHERE incident_uid = ?").get(incUid) as
      | { id: number; notes_json: string }
      | undefined;
    if (!row) throw new AppHttpError(404, "Incident not found");
    const notes = parseJsonSafe<Array<Record<string, unknown>>>(row.notes_json, []);
    notes.push({ author: actor, note, created_at: utcNowIso() });
    db.prepare("UPDATE phase5_incidents SET notes_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(notes), utcNowIso(), row.id);
    return { incident_uid: incUid, notes };
  });

  app.post("/api/v1/threat-intel/incidents/:uid/assess", async (req) => {
    const actor = requireAnalyst(req);
    const { uid: incUid } = req.params as { uid: string };
    const p5 = db.prepare("SELECT * FROM phase5_incidents WHERE incident_uid = ?").get(incUid) as Record<string, unknown> | undefined;
    if (!p5) throw new AppHttpError(404, "Incident not found");

    if (p5.legacy_incident_id) {
      const inv = investigateLegacyIncident(db, Number(p5.legacy_incident_id), { persistP5Assessment: true });
      recordPhase5Audit(db, { actor, action: "incident.assessed", objectType: "p5_incident", objectId: incUid });
      return {
        assessment_uid: uid("P5-ASM"),
        risk_score: inv.risk_score,
        confidence: inv.confidence,
        priority: inv.priority,
        summary: inv.summary,
        rationale: inv.assessment.explanation,
        missing_evidence: inv.missing_evidence,
        recommendations: inv.recommendations_p5,
        alternative_recommendations: [],
        mitre_techniques: inv.mitre_techniques,
        is_deterministic: true,
        llm_used: false,
      };
    }

    const mitre = deriveMitreTechniques({ title: String(p5.title), threatCategory: "Anomalous behavior" });
    return {
      assessment_uid: uid("P5-ASM"),
      risk_score: Number(p5.risk_score),
      confidence: 0.8,
      priority: String(p5.priority),
      summary: `Deterministic assessment for ${incUid}: ${p5.title}.`,
      rationale: "Evaluated without external LLM dependency.",
      missing_evidence: ["No linked legacy telemetry event attached."],
      recommendations: [],
      alternative_recommendations: [],
      mitre_techniques: mitre,
      is_deterministic: true,
      llm_used: false,
    };
  });

  app.get("/api/v1/threat-intel/incidents/:uid/report", async (req) => {
    requireAnalyst(req);
    const { uid: incUid } = req.params as { uid: string };
    const inc = db.prepare("SELECT * FROM phase5_incidents WHERE incident_uid = ?").get(incUid) as Record<string, unknown> | undefined;
    if (!inc) throw new AppHttpError(404, "Incident not found");
    return {
      generated_at: utcNowIso(),
      simulated_only: true,
      incident: inc,
      investigation: inc.legacy_incident_id ? investigateLegacyIncident(db, Number(inc.legacy_incident_id)) : null,
    };
  });

  // Phase 5 Response Execution Endpoints
  app.get("/api/v1/threat-intel/response/catalogue", async (req) => {
    requireAnalyst(req);
    return { actions: RESPONSE_CATALOGUE, simulated_only: true };
  });

  app.post("/api/v1/threat-intel/response/request", async (req, reply) => {
    const actor = requireAnalyst(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const res = requestResponseAction(
      db,
      {
        incident_id: Number(body.incident_id),
        action_type: String(body.action_type ?? ""),
        target_ref: String(body.target_ref ?? ""),
        idempotency_key: String(body.idempotency_key ?? uid("IDEM")),
        parameters: (body.parameters as Record<string, unknown>) ?? {},
      },
      actor,
      eventBus,
    );
    return reply.code(201).send({ created: res.created, ...res.execution });
  });

  app.post("/api/v1/threat-intel/response/:uid/approve", async (req) => {
    const actor = requireAnalyst(req);
    const { uid: exeUid } = req.params as { uid: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    return approveAndExecuteResponseAction(
      db,
      exeUid,
      actor,
      { reason: body.reason ? String(body.reason) : undefined, simulateFailure: Boolean(body.simulate_failure) },
      eventBus,
    );
  });

  app.post("/api/v1/threat-intel/response/:uid/reject", async (req) => {
    const actor = requireAnalyst(req);
    const { uid: exeUid } = req.params as { uid: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    return rejectResponseAction(db, exeUid, actor, body.reason ? String(body.reason) : undefined, eventBus);
  });

  app.post("/api/v1/threat-intel/response/:uid/rollback", async (req) => {
    const actor = requireAnalyst(req);
    const { uid: exeUid } = req.params as { uid: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    return rollbackResponseAction(db, exeUid, actor, body.reason ? String(body.reason) : undefined, eventBus);
  });

  app.get("/api/v1/threat-intel/response/executions", async (req) => {
    requireAnalyst(req);
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 25), 100));
    const where = q.status ? "WHERE status = ?" : "";
    const params = q.status ? [q.status] : [];
    const total = (db.prepare(`SELECT COUNT(*) as c FROM phase5_response_executions ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(`SELECT * FROM phase5_response_executions ${where} ORDER BY requested_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;
    return { items: rows.map(formatExecution), pagination: paginateMeta(total, page, pageSize) };
  });

  app.get("/api/v1/threat-intel/response/executions/:uid", async (req) => {
    requireAnalyst(req);
    const { uid: exeUid } = req.params as { uid: string };
    const row = db
      .prepare("SELECT * FROM phase5_response_executions WHERE execution_uid = ?")
      .get(exeUid) as Record<string, unknown> | undefined;
    if (!row) throw new AppHttpError(404, `Response execution '${exeUid}' not found`);
    return formatExecution(row);
  });

  // Automated SOAR Playbooks & Active Sandbox Controls
  app.get("/api/v1/soar/playbooks", async (req) => {
    requireAnalyst(req);
    return { items: listPlaybooks(db), simulated_only: true };
  });

  app.post("/api/v1/soar/playbooks", async (req, reply) => {
    const actor = requireAnalyst(req);
    const created = createPlaybook(db, (req.body ?? {}) as Record<string, unknown>, actor, eventBus);
    return reply.code(201).send(created);
  });

  app.patch("/api/v1/soar/playbooks/:playbookUid", async (req) => {
    const actor = requireAnalyst(req);
    const { playbookUid } = req.params as { playbookUid: string };
    return updatePlaybook(db, playbookUid, (req.body ?? {}) as Record<string, unknown>, actor, eventBus);
  });

  app.delete("/api/v1/soar/playbooks/:playbookUid", async (req) => {
    const actor = requireAnalyst(req);
    const { playbookUid } = req.params as { playbookUid: string };
    return deletePlaybook(db, playbookUid, actor);
  });

  app.post("/api/v1/soar/playbooks/:playbookUid/execute", async (req, reply) => {
    const actor = requireAnalyst(req);
    const { playbookUid } = req.params as { playbookUid: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    const run = executePlaybook(db, playbookUid, {
      incidentId: Number(body.incident_id),
      actor,
      detectionUid: body.detection_uid ? String(body.detection_uid) : null,
      targetOverride: body.target_override ? String(body.target_override) : null,
      eventBus,
    });
    return reply.code(201).send(run);
  });

  app.get("/api/v1/soar/playbook-runs", async (req) => {
    requireAnalyst(req);
    const q = req.query as Record<string, string | undefined>;
    return { items: listPlaybookRuns(db, q.limit ? Number(q.limit) : 30), simulated_only: true };
  });

  app.post("/api/v1/soar/playbook-runs/:runUid/rollback", async (req) => {
    const actor = requireAnalyst(req);
    const { runUid } = req.params as { runUid: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    return rollbackPlaybookRun(db, runUid, actor, body.reason ? String(body.reason) : undefined, eventBus);
  });

  app.get("/api/v1/soar/controls", async (req) => {
    requireAnalyst(req);
    const q = req.query as Record<string, string | undefined>;
    return { items: listSandboxControls(db, q.status), simulated_only: true };
  });

  app.get("/api/v1/threat-intel/audit", async (req) => {
    requireAnalyst(req);
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 25), 100));
    const total = (db.prepare("SELECT COUNT(*) as c FROM phase5_audit_events").get() as { c: number }).c;
    const rows = db
      .prepare("SELECT * FROM phase5_audit_events ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?")
      .all(pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => ({
        event_uid: String(r.event_uid),
        actor: String(r.actor),
        action: String(r.action),
        object_type: String(r.object_type),
        object_id: String(r.object_id),
        outcome: String(r.outcome),
        details: parseJsonSafe<Record<string, unknown>>(r.details_json as string, {}),
        created_at: String(r.created_at),
      })),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.get("/api/v1/threat-intel/effectiveness", async (req) => {
    requireAnalyst(req);
    return computeEffectivenessMetrics(db);
  });

  app.get("/api/v1/threat-intel/ml/status", async (req) => {
    requireAnalyst(req);
    return getPhase5MLAdapter().status();
  });

  app.post("/api/v1/threat-intel/pipeline/process", async (req) => {
    const actor = requireAnalyst(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const start = performance.now();

    let nodeRow: Record<string, unknown> | undefined;
    if (body.node_id) {
      nodeRow = db.prepare("SELECT * FROM network_nodes WHERE id = ?").get(Number(body.node_id)) as Record<string, unknown> | undefined;
    }
    const resolvedNodeType = (body.node_type ? String(body.node_type) : nodeRow ? String(nodeRow.node_type) : null);

    const mlAssessment = getPhase5MLAdapter().evaluateObservable(
      (body.features as Record<string, unknown>) ?? {},
      {
        nodeType: resolvedNodeType,
        temporalRegime: body.timestamp_utc ? String(body.timestamp_utc) : null,
      },
    );

    const corrs = correlateObservables(
      db,
      {
        nodeId: nodeRow ? Number(nodeRow.id) : null,
        sourceIp: body.source_ip ? String(body.source_ip) : null,
        destinationIp: body.destination_ip ? String(body.destination_ip) : null,
        domain: body.domain ? String(body.domain) : null,
        url: body.url ? String(body.url) : null,
        fileHash: body.file_hash ? String(body.file_hash) : null,
        anomalyScore: mlAssessment.anomaly_score,
      },
      actor,
    );

    const latency = Math.round((performance.now() - start) * 100) / 100;
    auditLog(db, { actor, action: "pipeline.process", targetType: "ml_pipeline", targetId: resolvedNodeType ?? "global" });

    return {
      status: "completed",
      latency_ms: latency,
      anomaly_score: mlAssessment.anomaly_score,
      ml_assessment: mlAssessment,
      node_context: {
        node_id: nodeRow ? Number(nodeRow.id) : null,
        node_found: body.node_id ? Boolean(nodeRow) : null,
        node_type: resolvedNodeType,
      },
      warnings: [],
      correlations: corrs,
      incidents: [],
      assessments: [],
    };
  });
}
