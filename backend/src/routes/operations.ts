import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { getDetector } from "../ml/isolationDetector.js";
import { getPhase5MLAdapter } from "../ml/conditionedMahalanobis.js";
import { auditLog, auditSummary, listUnifiedAuditEvents } from "../services/audit.js";
import {
  analyticsOverviewToCsv,
  analyticsOverviewToPdf,
  buildComparisonReport,
  buildIncidentReport,
  incidentReportToCsv,
  incidentReportToPdf,
  listReportableIncidents,
} from "../services/reporting.js";
import { buildAnalyticsOverview, buildDashboardOverview } from "../services/dashboardAndAnalytics.js";
import { syncFromLegacyIncident } from "../services/incidentsSync.js";
import { answerInvestigationQuery, investigateLegacyIncident } from "../services/investigation.js";
import {
  approveLegacyContainment,
  formatLegacyAction,
  recoverLegacyNode,
  rejectLegacyContainment,
} from "../services/responseOrchestrator.js";
import {
  createCustomScenario,
  deleteCustomScenario,
  listScenariosDb,
  updateCustomScenario,
} from "../simulation/scenarios.js";
import {
  generateAndPersistDataset,
  generatePhase3Campaign,
  generateTelemetryBatch,
  telemetryStats,
} from "../telemetry/generator.js";
import { formatThreatDetectionRow, consumeBusDetectionOutcome } from "../services/detectionPipeline.js";
import { createDetectionRule, deleteDetectionRule, listDetectionRules, updateDetectionRule } from "../services/detectionRules.js";
import { evaluatePolicy } from "../twin/policy.js";
import { AppHttpError } from "../types.js";
import { paginateMeta, parseJsonSafe, roundTo, sanitizeText, uid, utcNowIso, verifyAnalystToken } from "../utils/security.js";

function formatIncident(r: Record<string, unknown>) {
  return {
    id: Number(r.id),
    incident_uid: String(r.incident_uid),
    title: String(r.title),
    node_id: Number(r.node_id),
    node_code: String(r.node_code ?? ""),
    node_name: String(r.node_name ?? ""),
    node_status: String(r.node_status ?? "healthy"),
    detection_id: Number(r.detection_id ?? 0),
    simulation_session_id: r.simulation_session_id ? Number(r.simulation_session_id) : null,
    severity: String(r.severity),
    status: String(r.status),
    risk_score: Number(r.risk_score),
    analyst_decision: r.analyst_decision ? String(r.analyst_decision) : null,
    timeline: parseJsonSafe<Array<Record<string, unknown>>>(r.timeline_json as string, []),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
    closed_at: r.closed_at ? String(r.closed_at) : null,
    threat_category: r.threat_category ? String(r.threat_category) : null,
    anomaly_score: r.anomaly_score !== null && r.anomaly_score !== undefined ? Number(r.anomaly_score) : null,
    p5_incident_uid: r.p5_incident_uid ? String(r.p5_incident_uid) : null,
    campaign_uid: r.campaign_uid ? String(r.campaign_uid) : null,
    source_type: String(r.source_type ?? "ml_detection"),
  };
}

export function registerOperationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, settings, eventBus, engine } = ctx;

  app.get("/api/v1/dashboard/overview", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const hours = q.hours !== undefined ? Number(q.hours) : 24;
    return buildDashboardOverview(db, engine.status(), { hours });
  });

  // Telemetry APIs (note: telemetry/events omits campaign_uid & ground_truth_category intentionally)
  app.get("/api/v1/telemetry/events", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const conds: string[] = [];
    const params: Array<string | number> = [];

    if (q.node_code) {
      const node = db.prepare("SELECT id FROM network_nodes WHERE code = ?").get(q.node_code) as { id: number } | undefined;
      if (!node) throw new AppHttpError(404, "Node not found");
      conds.push("t.source_node_id = ?");
      params.push(node.id);
    }
    if (q.scenario) {
      conds.push("t.scenario_tag = ?");
      params.push(q.scenario);
    }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = (db.prepare(`SELECT COUNT(*) as c FROM telemetry_events t ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT t.id, t.event_uid, t.timestamp, t.source_node_id, s.code AS source_code,
                t.destination_node_id, d.code AS destination_code, t.traffic_bytes, t.connection_frequency,
                t.failed_connections, t.auth_failures, t.cpu_utilization, t.memory_utilization,
                t.packet_loss_pct, t.bytes_out_ratio, t.duration_ms, t.protocol, t.destination_port,
                t.source_ip, t.destination_ip, t.observable_domain, t.policy_status, t.scenario_tag, t.synthetic_label
         FROM telemetry_events t
         JOIN network_nodes s ON t.source_node_id = s.id
         LEFT JOIN network_nodes d ON t.destination_node_id = d.id
         ${where} ORDER BY t.timestamp DESC, t.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize);

    return { items: rows, pagination: paginateMeta(total, page, pageSize) };
  });

  app.get("/api/v1/telemetry/stats", async () => telemetryStats(db));

  app.post("/api/v1/telemetry/generate", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    return generateTelemetryBatch(db, {
      count: body.count ? Number(body.count) : 10,
      scenario: body.scenario ? String(body.scenario) : "normal",
      targetNodeCode: body.target_node_code ? String(body.target_node_code) : null,
      seed: body.seed !== undefined ? Number(body.seed) : 42,
      sourceIp: body.source_ip ? String(body.source_ip) : null,
      destinationIp: body.destination_ip ? String(body.destination_ip) : null,
      observableDomain: body.observable_domain ? String(body.observable_domain) : null,
      fileHash: body.file_hash ? String(body.file_hash) : null,
      eventBus,
    });
  });

  app.get("/api/v1/telemetry/datasets", async (req) => {
    verifyAnalystToken(req.headers["x-analyst-token"] as string | undefined, settings);
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 20), 100));
    const total = (db.prepare("SELECT COUNT(*) as c FROM telemetry_datasets").get() as { c: number }).c;
    const rows = db
      .prepare("SELECT * FROM telemetry_datasets ORDER BY id DESC LIMIT ? OFFSET ?")
      .all(pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;
    return {
      items: rows.map((d) => ({
        dataset_uid: d.dataset_uid,
        name: d.name,
        generator_version: d.generator_version,
        schema_version: d.schema_version,
        seed: d.seed,
        event_count: d.event_count,
        label_distribution: parseJsonSafe<Record<string, number>>(d.label_distribution_json as string, {}),
        created_at: d.created_at,
      })),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.post("/api/v1/telemetry/datasets/generate", async (req) => {
    verifyAnalystToken(req.headers["x-analyst-token"] as string | undefined, settings);
    const body = (req.body ?? {}) as Record<string, unknown>;
    return generateAndPersistDataset(db, {
      name: String(body.name ?? "nexus-sentinel-dataset"),
      seed: body.seed ? Number(body.seed) : 42,
      normalCount: body.normal_count !== undefined ? Number(body.normal_count) : 25,
      anomalyCounts: (body.anomaly_counts as Record<string, number>) ?? {},
      intensity: body.intensity ? Number(body.intensity) : 1.8,
    });
  });

  app.post("/api/v1/telemetry/campaigns/generate", async (req) => {
    verifyAnalystToken(req.headers["x-analyst-token"] as string | undefined, settings);
    const body = (req.body ?? {}) as Record<string, unknown>;
    return generatePhase3Campaign(db, {
      scenarioId: String(body.scenario_id ?? "multi_stage_apt_campaign"),
      sourceNodeCode: body.source_node_code ? String(body.source_node_code) : null,
      targetNodeCode: body.target_node_code ? String(body.target_node_code) : null,
      seed: body.seed ? Number(body.seed) : 42,
      maxEvents: body.max_events ? Number(body.max_events) : 20,
      intensity: body.intensity ? Number(body.intensity) : 1.8,
      eventBus,
    });
  });

  // Detection Alerts & Configurable Security Analytics Rules APIs
  app.get("/api/v1/detection/threats", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const conds: string[] = [];
    const params: Array<string | number> = [];

    if (q.severity) {
      conds.push("d.severity = ?");
      params.push(q.severity.toUpperCase());
    }
    if (q.category) {
      conds.push("d.threat_category = ?");
      params.push(q.category);
    }
    if (q.rule_uid) {
      conds.push("d.rule_uid = ?");
      params.push(q.rule_uid);
    }
    if (q.rule_type) {
      conds.push("d.rule_type = ?");
      params.push(q.rule_type);
    }
    if (q.status) {
      conds.push("d.alert_status = ?");
      params.push(q.status.toLowerCase());
    }
    if (q.node_code) {
      const node = db.prepare("SELECT id FROM network_nodes WHERE code = ?").get(q.node_code) as { id: number } | undefined;
      if (!node) throw new AppHttpError(404, "Node not found");
      conds.push("(d.node_id = ? OR d.destination_node_id = ?)");
      params.push(node.id, node.id);
    }
    if (q.search && q.search.trim()) {
      const like = `%${q.search.trim()}%`;
      conds.push(
        "(d.detection_uid LIKE ? OR n.code LIKE ? OR n.name LIKE ? OR COALESCE(dn.code, '') LIKE ? OR COALESCE(d.rule_name, '') LIKE ? OR COALESCE(d.rule_uid, '') LIKE ? OR d.threat_category LIKE ? OR d.explanation LIKE ? OR COALESCE(d.source_ip, '') LIKE ? OR COALESCE(d.destination_ip, '') LIKE ?)",
      );
      params.push(like, like, like, like, like, like, like, like, like, like);
    }

    const SORT_MAP: Record<string, string> = {
      detected_at: "d.detected_at",
      last_seen_at: "COALESCE(d.last_seen_at, d.detected_at)",
      risk_score: "d.risk_score",
      confidence: "d.confidence",
      anomaly_score: "d.anomaly_score",
      suppressed_count: "d.suppressed_count",
      severity: "CASE d.severity WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END",
    };
    const sortExpr = SORT_MAP[String(q.sort_by ?? "detected_at")] ?? "d.detected_at";
    const sortDir = String(q.sort_order ?? "desc").toLowerCase() === "asc" ? "ASC" : "DESC";

    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM threat_detections d
           JOIN network_nodes n ON d.node_id = n.id
           LEFT JOIN network_nodes dn ON d.destination_node_id = dn.id ${where}`,
        )
        .get(...params) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT d.*, n.code AS node_code, n.name AS node_name,
                dn.code AS dest_node_code, dn.name AS dest_node_name
         FROM threat_detections d
         JOIN network_nodes n ON d.node_id = n.id
         LEFT JOIN network_nodes dn ON d.destination_node_id = dn.id
         ${where} ORDER BY ${sortExpr} ${sortDir}, d.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    return {
      items: rows.map((row) => formatThreatDetectionRow(db, row)),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.get("/api/v1/detection/threats/:id", async (req) => {
    const raw = (req.params as { id: string }).id;
    const byUid = raw.startsWith("DET-");
    const row = db
      .prepare(
        `SELECT d.*, n.code AS node_code, n.name AS node_name,
                dn.code AS dest_node_code, dn.name AS dest_node_name
         FROM threat_detections d
         JOIN network_nodes n ON d.node_id = n.id
         LEFT JOIN network_nodes dn ON d.destination_node_id = dn.id
         WHERE ${byUid ? "d.detection_uid = ?" : "d.id = ?"}`,
      )
      .get(byUid ? raw : Number(raw)) as Record<string, unknown> | undefined;
    if (!row) throw new AppHttpError(404, "Detection alert not found");
    return formatThreatDetectionRow(db, row);
  });

  app.post("/api/v1/detection/threats/:id/acknowledge", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const existing = db.prepare("SELECT * FROM threat_detections WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new AppHttpError(404, "Detection alert not found");

    const now = utcNowIso();
    const actor = sanitizeText(String(body.actor ?? "soc-analyst"), 80, "actor");
    const note = body.note ? sanitizeText(String(body.note), 300, "note") : "Alert acknowledged by analyst";

    db.prepare(
      `UPDATE threat_detections
       SET alert_status = 'acknowledged', acknowledged_by = ?, acknowledged_at = ?, acknowledgement_note = ?
       WHERE id = ?`,
    ).run(actor, now, note, id);

    auditLog(db, {
      actor,
      action: "detection.acknowledge",
      targetType: "threat_detection",
      targetId: String(existing.detection_uid),
      details: { note },
    });
    eventBus.publish(
      {
        event_type: "detection",
        channel: "detection",
        source_module: "detection_triage",
        entity_type: "threat_detection",
        entity_id: String(existing.detection_uid),
        severity: String(existing.severity),
        payload: {
          action: "acknowledged",
          detection_uid: existing.detection_uid,
          alert_status: "acknowledged",
          acknowledged_by: actor,
          note,
        },
      },
      db,
    );

    const updated = db
      .prepare(
        `SELECT d.*, n.code AS node_code, n.name AS node_name,
                dn.code AS dest_node_code, dn.name AS dest_node_name
         FROM threat_detections d
         JOIN network_nodes n ON d.node_id = n.id
         LEFT JOIN network_nodes dn ON d.destination_node_id = dn.id
         WHERE d.id = ?`,
      )
      .get(id) as Record<string, unknown>;
    return formatThreatDetectionRow(db, updated);
  });

  app.patch("/api/v1/detection/threats/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const existing = db.prepare("SELECT * FROM threat_detections WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new AppHttpError(404, "Detection alert not found");

    const allowed = new Set(["open", "acknowledged", "investigating", "resolved", "dismissed"]);
    const nextStatus = body.alert_status ? String(body.alert_status).toLowerCase() : String(existing.alert_status ?? "open");
    if (!allowed.has(nextStatus)) {
      throw new AppHttpError(422, `Invalid alert_status '${nextStatus}'`);
    }

    const now = utcNowIso();
    const actor = sanitizeText(String(body.actor ?? "soc-analyst"), 80, "actor");
    const note =
      body.acknowledgement_note !== undefined
        ? sanitizeText(String(body.acknowledgement_note), 300, "acknowledgement_note")
        : (existing.acknowledgement_note as string | null);

    const ackBy = nextStatus === "acknowledged" || existing.acknowledged_by ? String(existing.acknowledged_by ?? actor) : null;
    const ackAt = nextStatus === "acknowledged" || existing.acknowledged_at ? String(existing.acknowledged_at ?? now) : null;

    db.prepare(
      `UPDATE threat_detections
       SET alert_status = ?, acknowledged_by = ?, acknowledged_at = ?, acknowledgement_note = ?
       WHERE id = ?`,
    ).run(nextStatus, ackBy, ackAt, note, id);

    if (existing.incident_id) {
      const inc = db.prepare("SELECT id, timeline_json FROM security_incidents WHERE id = ?").get(existing.incident_id as number) as
        | { id: number; timeline_json: string }
        | undefined;
      if (inc) {
        const tl = parseJsonSafe<Array<Record<string, unknown>>>(inc.timeline_json, []);
        tl.push({
          timestamp: now,
          event: `alert_${nextStatus}`,
          actor,
          detail: `Alert ${existing.detection_uid} updated to '${nextStatus}'${note ? `: ${note}` : "."}`,
        });
        db.prepare("UPDATE security_incidents SET timeline_json = ?, updated_at = ? WHERE id = ?").run(
          JSON.stringify(tl.slice(-20)),
          now,
          inc.id,
        );
      }
    }

    auditLog(db, {
      actor,
      action: "detection.status_update",
      targetType: "threat_detection",
      targetId: String(existing.detection_uid),
      details: { alert_status: nextStatus, note },
    });
    eventBus.publish(
      {
        event_type: "detection",
        channel: "detection",
        source_module: "detection_triage",
        entity_type: "threat_detection",
        entity_id: String(existing.detection_uid),
        severity: String(existing.severity),
        payload: {
          action: "status_updated",
          detection_uid: existing.detection_uid,
          alert_status: nextStatus,
        },
      },
      db,
    );

    const updated = db
      .prepare(
        `SELECT d.*, n.code AS node_code, n.name AS node_name,
                dn.code AS dest_node_code, dn.name AS dest_node_name
         FROM threat_detections d
         JOIN network_nodes n ON d.node_id = n.id
         LEFT JOIN network_nodes dn ON d.destination_node_id = dn.id
         WHERE d.id = ?`,
      )
      .get(id) as Record<string, unknown>;
    return formatThreatDetectionRow(db, updated);
  });

  app.get("/api/v1/detection/stats", async () => {
    const total = (db.prepare("SELECT COUNT(*) as c FROM threat_detections").get() as { c: number }).c;
    const rows = db.prepare("SELECT severity, COUNT(*) as c FROM threat_detections GROUP BY severity").all() as Array<{ severity: string; c: number }>;
    const statusRows = db
      .prepare("SELECT COALESCE(alert_status, 'open') as status, COUNT(*) as c FROM threat_detections GROUP BY alert_status")
      .all() as Array<{ status: string; c: number }>;
    const agg = db
      .prepare(
        `SELECT COALESCE(AVG(anomaly_score), 0) as mean_anom,
                COALESCE(AVG(risk_score), 0) as mean_risk,
                COALESCE(AVG(confidence), 0) as mean_conf,
                COALESCE(SUM(suppressed_count), 0) as suppressed_dupes
         FROM threat_detections`,
      )
      .get() as { mean_anom: number; mean_risk: number; mean_conf: number; suppressed_dupes: number };

    const rules = listDetectionRules(db);
    const sevDist: Record<string, number> = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
    for (const r of rows) sevDist[r.severity] = r.c;
    const statusDist: Record<string, number> = { open: 0, acknowledged: 0, investigating: 0, resolved: 0, dismissed: 0 };
    for (const s of statusRows) statusDist[s.status] = s.c;

    return {
      total_detections: total,
      open_alerts: statusDist.open,
      acknowledged_alerts: statusDist.acknowledged,
      investigating_alerts: statusDist.investigating,
      resolved_alerts: statusDist.resolved,
      suppressed_duplicates: Number(agg.suppressed_dupes ?? 0),
      severity_distribution: sevDist,
      status_distribution: statusDist,
      mean_anomaly_score: Math.round(agg.mean_anom * 10000) / 10000,
      mean_risk_score: Math.round(agg.mean_risk * 10) / 10,
      mean_confidence: Math.round(agg.mean_conf * 10000) / 10000,
      rules_total: rules.length,
      rules_enabled: rules.filter((r) => r.enabled).length,
      by_rule: rules.map((r) => ({
        rule_uid: r.rule_uid,
        name: r.name,
        rule_type: r.rule_type,
        hits_count: r.hits_count,
        suppressed_count: r.suppressed_count,
        enabled: r.enabled,
      })),
      model: getDetector().metadata(),
      synthetic_only: true,
    };
  });

  app.get("/api/v1/detection/rules", async () => ({
    items: listDetectionRules(db),
    synthetic_only: true,
  }));

  app.post("/api/v1/detection/rules", async (req, reply) => {
    verifyAnalystToken(req.headers["x-analyst-token"] as string | undefined, settings);
    const created = createDetectionRule(db, (req.body ?? {}) as Record<string, unknown>, "soc-analyst", eventBus);
    return reply.code(201).send(created);
  });

  app.patch("/api/v1/detection/rules/:ruleUid", async (req) => {
    verifyAnalystToken(req.headers["x-analyst-token"] as string | undefined, settings);
    const { ruleUid } = req.params as { ruleUid: string };
    return updateDetectionRule(db, ruleUid, (req.body ?? {}) as Record<string, unknown>, "soc-analyst", eventBus);
  });

  app.delete("/api/v1/detection/rules/:ruleUid", async (req) => {
    verifyAnalystToken(req.headers["x-analyst-token"] as string | undefined, settings);
    const { ruleUid } = req.params as { ruleUid: string };
    return deleteDetectionRule(db, ruleUid, "soc-analyst", eventBus);
  });

  // Incident APIs
  app.get("/api/v1/incidents", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const conds: string[] = [];
    const params: Array<string> = [];
    if (q.severity) { conds.push("i.severity = ?"); params.push(q.severity.toUpperCase()); }
    if (q.status) { conds.push("i.status = ?"); params.push(q.status); }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = (db.prepare(`SELECT COUNT(*) as c FROM security_incidents i ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT i.*, n.code AS node_code, n.name AS node_name, n.status AS node_status, d.threat_category, d.anomaly_score
         FROM security_incidents i
         JOIN network_nodes n ON i.node_id = n.id
         LEFT JOIN threat_detections d ON i.detection_id = d.id
         ${where} ORDER BY i.created_at DESC, i.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    return { items: rows.map(formatIncident), pagination: paginateMeta(total, page, pageSize) };
  });

  app.get("/api/v1/incidents/unified", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const conds: string[] = [];
    const params: Array<string> = [];
    if (q.severity) { conds.push("p.severity = ?"); params.push(q.severity.toUpperCase()); }
    if (q.status) { conds.push("p.status = ?"); params.push(q.status.toUpperCase()); }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = (db.prepare(`SELECT COUNT(*) as c FROM phase5_incidents p ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT p.*, n.code AS node_code, n.status AS node_status, l.incident_uid AS legacy_incident_uid, l.status AS legacy_status
         FROM phase5_incidents p
         LEFT JOIN network_nodes n ON p.source_node_id = n.id
         LEFT JOIN security_incidents l ON p.legacy_incident_id = l.id
         ${where} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    return {
      items: rows.map((r) => ({
        id: Number(r.id),
        incident_uid: String(r.incident_uid),
        legacy_incident_id: r.legacy_incident_id ? Number(r.legacy_incident_id) : null,
        legacy_incident_uid: r.legacy_incident_uid ? String(r.legacy_incident_uid) : null,
        legacy_status: r.legacy_status ? String(r.legacy_status) : null,
        title: String(r.title),
        severity: String(r.severity),
        priority: String(r.priority),
        risk_score: Number(r.risk_score),
        status: String(r.status),
        assigned_to: r.assigned_to ? String(r.assigned_to) : null,
        node_id: r.source_node_id ? Number(r.source_node_id) : null,
        node_code: r.node_code ? String(r.node_code) : null,
        node_status: r.node_status ? String(r.node_status) : null,
        campaign_uid: r.campaign_uid ? String(r.campaign_uid) : null,
        created_at: String(r.created_at),
      })),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.patch("/api/v1/incidents/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const cur = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!cur) throw new AppHttpError(404, "Incident not found");

    const now = utcNowIso();
    const tl = parseJsonSafe<Array<Record<string, unknown>>>(cur.timeline_json as string, []);
    let nextStatus = String(cur.status);
    let closedAt = cur.closed_at ? String(cur.closed_at) : null;

    if (body.status) {
      const reqSt = String(body.status);
      if (reqSt === "contained" || reqSt === "recovered") {
        throw new AppHttpError(409, "Containment and recovery statuses require the approved response workflow");
      }
      tl.push({ timestamp: now, event: "status_updated", actor: "analyst", detail: `Status changed from ${nextStatus} to ${reqSt}.` });
      nextStatus = reqSt;
      if (reqSt === "dismissed") closedAt = now;
    }

    const decision = body.analyst_decision !== undefined ? sanitizeText(String(body.analyst_decision), 200, "analyst_decision") : (cur.analyst_decision as string | null);
    db.prepare(`UPDATE security_incidents SET status = ?, analyst_decision = ?, timeline_json = ?, updated_at = ?, closed_at = ? WHERE id = ?`).run(
      nextStatus,
      decision,
      JSON.stringify(tl),
      now,
      closedAt,
      id,
    );

    syncFromLegacyIncident(db, id, "analyst", "status_updated");
    auditLog(db, {
      actor: "analyst",
      action: "incident.update",
      targetType: "security_incident",
      targetId: String(cur.incident_uid),
      details: { status: body.status ?? null, analyst_decision: decision },
    });

    const row = db
      .prepare(
        `SELECT i.*, n.code AS node_code, n.name AS node_name, n.status AS node_status, d.threat_category, d.anomaly_score
         FROM security_incidents i JOIN network_nodes n ON i.node_id = n.id
         LEFT JOIN threat_detections d ON i.detection_id = d.id WHERE i.id = ?`,
      )
      .get(id) as Record<string, unknown>;
    const out = formatIncident(row);
    eventBus.publish({
      event_type: "incident",
      channel: "incident",
      source_module: "incident_command",
      entity_type: "security_incident",
      entity_id: out.incident_uid,
      severity: out.severity,
      payload: out,
    }, db);
    return out;
  });

  // Intelligence & Investigation APIs (NEXUS AI INTELLIGENCE)
  app.get("/api/v1/intelligence/assessment/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const incRow = db
      .prepare(
        `SELECT i.*, n.code AS node_code, n.name AS node_name, n.status AS node_status, d.threat_category, d.anomaly_score
         FROM security_incidents i JOIN network_nodes n ON i.node_id = n.id
         LEFT JOIN threat_detections d ON i.detection_id = d.id WHERE i.id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!incRow) throw new AppHttpError(404, "Incident not found");

    const inv = investigateLegacyIncident(db, id, { persistP5Assessment: false });
    const recs = db
      .prepare("SELECT * FROM ai_recommendations WHERE incident_id = ? ORDER BY priority ASC, id ASC")
      .all(id);

    const anyExecuted = (
      db.prepare("SELECT COUNT(*) as c FROM response_actions WHERE incident_id = ? AND status = 'executed'").get(id) as { c: number }
    ).c;

    return {
      incident: formatIncident(incRow),
      assessment: inv.assessment,
      summary: inv.summary,
      threat_classification: String(incRow.threat_category ?? "anomalous_behavior"),
      severity: inv.severity,
      risk_score: inv.risk_score,
      evidence: inv.evidence,
      potential_business_impact: inv.potential_business_impact,
      recommendations: recs,
      recovery_recommendations: inv.recovery_recommendations,
      confidence: inv.confidence,
      confidence_definition: "Normalized calibrated certainty in synthetic deviation family [0, 1].",
      explanation_source: inv.explanation_source,
      simulation_notice: inv.simulation_notice,
      approval_status: anyExecuted > 0 ? "approved" : "pending",
    };
  });

  app.get("/api/v1/intelligence/investigation/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const incRow = db
      .prepare(
        `SELECT i.*, n.code AS node_code, n.name AS node_name, n.status AS node_status, d.threat_category, d.anomaly_score
         FROM security_incidents i JOIN network_nodes n ON i.node_id = n.id
         LEFT JOIN threat_detections d ON i.detection_id = d.id WHERE i.id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!incRow) throw new AppHttpError(404, "Incident not found");

    const inv = investigateLegacyIncident(db, id, { persistP5Assessment: false });
    return {
      incident: formatIncident(incRow),
      summary: inv.summary,
      explanation_source: inv.explanation_source,
      risk_score: inv.risk_score,
      priority: inv.priority,
      confidence: inv.confidence,
      severity: inv.severity,
      evidence: inv.evidence,
      missing_evidence: inv.missing_evidence,
      suspicious_patterns: inv.suspicious_patterns,
      mitre_techniques: inv.mitre_techniques,
      blast_radius: inv.blast_radius,
      attack_chain: inv.attack_chain,
      action_consequences: inv.action_consequences,
      related_detections: inv.related_detections,
      recent_telemetry: inv.recent_telemetry,
      investigation_timeline: inv.investigation_timeline,
      recommendations: inv.recommendations_p5,
      simulation_notice: inv.simulation_notice,
    };
  });

  app.post("/api/v1/intelligence/investigate", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const incidentId = Number(body.incident_id);
    const question = sanitizeText(String(body.question ?? ""), 500, "question");
    const exists = db.prepare("SELECT id FROM security_incidents WHERE id = ?").get(incidentId);
    if (!exists) throw new AppHttpError(404, "Incident not found");
    return answerInvestigationQuery(db, incidentId, question, settings);
  });

  app.get("/api/v1/intelligence/model", async () => ({
    ...getDetector().metadata(),
    primary_phase4_model: getPhase5MLAdapter().status(),
    llm_explanation_enabled: settings.llmEnabled && Boolean(settings.openaiApiKey),
    deterministic_fallback: true,
    synthetic_training_only: true,
  }));

  // Response APIs
  app.post("/api/v1/response/approve", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = (body.approval_token as string | undefined) || (req.headers["x-analyst-token"] as string | undefined);
    return approveLegacyContainment(db, settings, {
      incidentId: Number(body.incident_id),
      approvalToken: token,
      actor: body.actor ? String(body.actor) : undefined,
      note: body.note ? String(body.note) : null,
    }, eventBus);
  });

  app.post("/api/v1/response/reject", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = (body.approval_token as string | undefined) || (req.headers["x-analyst-token"] as string | undefined);
    return rejectLegacyContainment(db, settings, {
      incidentId: Number(body.incident_id),
      approvalToken: token,
      actor: body.actor ? String(body.actor) : undefined,
      reason: body.reason ? String(body.reason) : null,
    }, eventBus);
  });

  app.post("/api/v1/response/recover", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = (body.approval_token as string | undefined) || (req.headers["x-analyst-token"] as string | undefined);
    return recoverLegacyNode(db, settings, {
      incidentId: Number(body.incident_id),
      approvalToken: token,
      actor: body.actor ? String(body.actor) : undefined,
      note: body.note ? String(body.note) : null,
    }, eventBus);
  });

  app.get("/api/v1/response/actions", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const incId = q.incident_id ? Number(q.incident_id) : null;
    const where = incId ? "WHERE incident_id = ?" : "";
    const params = incId ? [incId] : [];
    const total = (db.prepare(`SELECT COUNT(*) as c FROM response_actions ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(`SELECT * FROM response_actions ${where} ORDER BY requested_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;
    return { items: rows.map(formatLegacyAction), pagination: paginateMeta(total, page, pageSize) };
  });

  // Simulation APIs
  app.post("/api/v1/simulation/start", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    return engine.start({
      scenario: body.scenario ? String(body.scenario) : "network_recon",
      targetNodeCode: body.target_node_code ? String(body.target_node_code) : null,
      seed: body.seed !== undefined ? Number(body.seed) : 42,
      intensity: body.intensity !== undefined ? Number(body.intensity) : undefined,
      speedMultiplier: body.speed_multiplier !== undefined ? Number(body.speed_multiplier) : undefined,
    });
  });

  app.post("/api/v1/simulation/pause", async () => engine.pause());
  app.post("/api/v1/simulation/resume", async () => engine.resume());
  app.post("/api/v1/simulation/stop", async () => engine.stop());
  app.post("/api/v1/simulation/step", async () => engine.step());
  app.post("/api/v1/simulation/replay", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    return engine.replay({
      sessionId: body.session_id !== undefined ? Number(body.session_id) : null,
      seed: body.seed !== undefined ? Number(body.seed) : null,
    });
  });
  app.post("/api/v1/simulation/speed", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    return engine.setSpeed(Number(body.speed_multiplier ?? 1.0));
  });
  app.post("/api/v1/simulation/reset", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    return engine.reset(body.seed ? Number(body.seed) : 42);
  });
  app.get("/api/v1/simulation/status", async () => engine.status());
  app.get("/api/v1/simulation/report", async () => engine.buildEvaluationReport());
  app.get("/api/v1/simulation/runs/:id/report", async (req) => {
    const id = Number((req.params as { id: string }).id);
    return engine.buildEvaluationReport(id);
  });
  app.get("/api/v1/simulation/runs", async (req) => {
    const limit = Number((req.query as Record<string, string | undefined>).limit ?? 20);
    return { items: engine.listRuns(limit) };
  });

  app.get("/api/v1/simulation/scenarios", async () => ({
    scenarios: listScenariosDb(db),
  }));

  app.post("/api/v1/simulation/scenarios", async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = req.headers["x-analyst-token"] as string | undefined;
    const created = createCustomScenario(db, settings, eventBus, body as Parameters<typeof createCustomScenario>[3], token);
    return reply.code(201).send(created);
  });

  app.patch("/api/v1/simulation/scenarios/:scenarioKey", async (req) => {
    const { scenarioKey } = req.params as { scenarioKey: string };
    const token = req.headers["x-analyst-token"] as string | undefined;
    return updateCustomScenario(db, settings, scenarioKey, (req.body ?? {}) as Record<string, unknown>, token);
  });

  app.delete("/api/v1/simulation/scenarios/:scenarioKey", async (req) => {
    const { scenarioKey } = req.params as { scenarioKey: string };
    const token = req.headers["x-analyst-token"] as string | undefined;
    deleteCustomScenario(db, settings, scenarioKey, token);
    return { deleted: true, scenario_key: scenarioKey };
  });

  // Analytics & Executive Reporting APIs
  app.get("/api/v1/analytics/overview", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    if (q.severity && !["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(q.severity.toUpperCase())) {
      throw new AppHttpError(422, "Invalid severity filter");
    }
    return buildAnalyticsOverview(db, {
      hours: q.hours !== undefined && q.hours !== "" ? Number(q.hours) : 24,
      severity: q.severity,
      category: q.category,
    });
  });

  app.get("/api/v1/analytics/compare", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const mode = q.mode === "runs" ? "runs" : "periods";
    return buildComparisonReport(db, {
      mode,
      runA: q.run_a ? Number(q.run_a) : undefined,
      runB: q.run_b ? Number(q.run_b) : undefined,
      hours: q.hours ? Number(q.hours) : 24,
    });
  });

  app.get("/api/v1/analytics/export", async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const format = String(q.format ?? "csv").toLowerCase();
    const overview = buildAnalyticsOverview(db, {
      hours: q.hours !== undefined && q.hours !== "" ? Number(q.hours) : 24,
      severity: q.severity,
      category: q.category,
    });
    if (format === "pdf") {
      const pdfBuf = analyticsOverviewToPdf(overview);
      reply.header("Content-Type", "application/pdf");
      reply.header("Content-Disposition", `attachment; filename="nexus-sentinel-analytics.pdf"`);
      return reply.send(pdfBuf);
    }
    const csv = analyticsOverviewToCsv(overview);
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="nexus-sentinel-analytics.csv"`);
    return reply.send(csv);
  });

  app.get("/api/v1/reports/incidents", async () => ({
    items: listReportableIncidents(db),
    data_provenance: "stored_sqlite_records_only",
  }));

  app.get("/api/v1/reports/incidents/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as Record<string, string | undefined>;
    const format = String(q.format ?? "json").toLowerCase();
    const report = buildIncidentReport(db, id);
    if (format === "pdf") {
      const pdfBuf = incidentReportToPdf(report);
      reply.header("Content-Type", "application/pdf");
      reply.header("Content-Disposition", `attachment; filename="${report.report_uid}.pdf"`);
      return reply.send(pdfBuf);
    }
    if (format === "csv") {
      const csv = incidentReportToCsv(report);
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="${report.report_uid}.csv"`);
      return reply.send(csv);
    }
    return report;
  });

  app.get("/api/v1/analytics/threat-trends", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    return { items: buildAnalyticsOverview(db, { hours: q.hours ? Number(q.hours) : undefined, severity: q.severity, category: q.category }).threat_trends };
  });

  // Events & Audit Ledger APIs
  app.post("/api/v1/events/ingest", async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const srcCode = String(body.node_code ?? "NS-SRV-003");
    const src = db.prepare("SELECT * FROM network_nodes WHERE code = ?").get(srcCode) as Record<string, unknown> | undefined;
    if (!src) throw new AppHttpError(404, `Source node not found: ${srcCode}`);

    const dstCode = body.destination_node_code ? String(body.destination_node_code) : null;
    const dst = dstCode
      ? (db.prepare("SELECT * FROM network_nodes WHERE code = ?").get(dstCode) as Record<string, unknown> | undefined)
      : undefined;
    if (dstCode && !dst) throw new AppHttpError(404, `Destination node not found: ${dstCode}`);

    const proto = String(body.protocol ?? "HTTPS");
    const port = body.destination_port !== undefined ? Number(body.destination_port) : 443;
    const polEval = dst
      ? evaluatePolicy(db, {
          sourceNode: { id: Number(src.id), code: String(src.code), zone: String(src.zone) },
          destinationNode: { id: Number(dst.id), code: String(dst.code), zone: String(dst.zone) },
          protocol: proto,
          destinationPort: port,
        })
      : { policy_status: String(body.policy_status ?? "permitted") };

    const effectivePolicy = body.policy_status ? String(body.policy_status) : polEval.policy_status;
    const scenarioTag = String(body.scenario_tag ?? "central_event_ingest");
    const evUid = uid("EVT");
    const ts = utcNowIso();

    const telInfo = db
      .prepare(
        `INSERT INTO telemetry_events
         (event_uid, timestamp, source_node_id, destination_node_id, traffic_bytes, connection_frequency,
          failed_connections, auth_failures, cpu_utilization, memory_utilization, packet_loss_pct, bytes_out_ratio,
          duration_ms, protocol, destination_port, source_ip, destination_ip, observable_domain, file_hash,
          policy_status, scenario_tag, synthetic_label, ground_truth_category, is_policy_violation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        evUid,
        ts,
        src.id as number,
        dst ? (dst.id as number) : null,
        roundTo(Number(body.traffic_bytes ?? 14000), 2),
        roundTo(Number(body.connection_frequency ?? 18), 2),
        roundTo(Number(body.failed_connections ?? 1), 2),
        roundTo(Number(body.auth_failures ?? 0), 2),
        roundTo(Number(body.cpu_utilization ?? 26), 2),
        roundTo(Number(body.memory_utilization ?? 42), 2),
        roundTo(Number(body.packet_loss_pct ?? 0.3), 2),
        roundTo(Number(body.bytes_out_ratio ?? 0.34), 4),
        roundTo(Number(body.duration_ms ?? 90), 2),
        proto,
        port,
        body.source_ip ? String(body.source_ip) : String(src.synthetic_ip),
        body.destination_ip ? String(body.destination_ip) : dst ? String(dst.synthetic_ip) : null,
        body.observable_domain ? String(body.observable_domain) : null,
        body.file_hash ? String(body.file_hash) : null,
        effectivePolicy,
        scenarioTag,
        scenarioTag === "normal" ? "normal" : "anomalous",
        scenarioTag,
        effectivePolicy === "prohibited" ? 1 : 0,
      );

    // Publish directly to Central Event Engine (SharedEventBus), which drives detection automatically
    const busRecord = eventBus.publish(
      {
        event_type: "telemetry",
        channel: "telemetry",
        source_module: String(body.source_module ?? "central_event_ingest"),
        entity_type: "telemetry_event",
        entity_id: evUid,
        severity: effectivePolicy === "prohibited" ? "MEDIUM" : "INFO",
        payload: {
          telemetry_event_id: Number(telInfo.lastInsertRowid),
          event_uid: evUid,
          node_code: srcCode,
          destination_node_id: dst ? Number(dst.id) : null,
          destination_node_code: dst ? String(dst.code) : null,
          protocol: proto,
          destination_port: port,
          scenario_tag: scenarioTag,
          policy_status: effectivePolicy,
          timestamp: ts,
        },
      },
      db,
    );

    const outcome = consumeBusDetectionOutcome(evUid);
    return reply.code(201).send({
      originating_event_uid: busRecord.event_uid,
      telemetry_event_uid: evUid,
      source_node_code: srcCode,
      destination_node_code: dst ? String(dst.code) : null,
      detection: outcome?.detection ?? null,
      incident: outcome?.incident ?? null,
      suppressed: outcome?.suppressed ?? false,
      suppressed_by_alert_uid: outcome?.suppressed_by_alert_uid ?? null,
    });
  });

  app.get("/api/v1/events/recent", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const limit = Math.max(1, Math.min(Number(q.limit ?? 50), 200));
    const mem = eventBus.recent({ channel: q.channel, event_type: q.event_type, limit });
    if (mem.length > 0) return { items: mem, source: "event_bus_buffer" };

    const conds: string[] = [];
    const params: Array<string | number> = [];
    if (q.channel) { conds.push("channel = ?"); params.push(q.channel); }
    if (q.event_type) { conds.push("event_type = ?"); params.push(q.event_type); }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const rows = db
      .prepare(`SELECT * FROM platform_events ${where} ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(...params, limit) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => ({
        event_uid: String(r.event_uid),
        event_type: String(r.event_type),
        channel: String(r.channel),
        source_module: String(r.source_module),
        entity_type: String(r.entity_type),
        entity_id: String(r.entity_id),
        severity: String(r.severity),
        simulation_session_id: r.simulation_session_id ? Number(r.simulation_session_id) : null,
        payload: parseJsonSafe<Record<string, unknown>>(r.payload_json as string, {}),
        timestamp: String(r.created_at),
      })),
      source: "platform_events",
    };
  });

  app.get("/api/v1/audit/events", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const res = listUnifiedAuditEvents(db, {
      source: (q.source as "all" | "platform" | "threat_intel") ?? "all",
      action: q.action,
      actor: q.actor,
      outcome: q.outcome,
      hours: q.hours ? Number(q.hours) : undefined,
      page,
      pageSize,
    });
    return { items: res.items, pagination: paginateMeta(res.total, page, pageSize) };
  });

  app.get("/api/v1/audit/summary", async () => auditSummary(db));
}
