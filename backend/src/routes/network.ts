import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { getNetworkSummary, nodeRowToOut, nodesToOut, registerAsset, updateAsset } from "../twin/assets.js";
import { classifyConnections, evaluatePolicy } from "../twin/policy.js";
import { computeReachability, type ReachabilityMode } from "../twin/reachability.js";
import { applyConnectionRemediation } from "../twin/remediation.js";
import { AppHttpError, type EnforcementState, type MonitoringLevel, type NodeType } from "../types.js";
import { paginateMeta, parseJsonSafe, sanitizeText, utcNowIso, verifyAnalystToken } from "../utils/security.js";

function formatConnection(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    source_id: Number(row.source_id),
    target_id: Number(row.target_id),
    source_code: String(row.source_code),
    target_code: String(row.target_code),
    link_type: String(row.link_type),
    bandwidth_mbps: Number(row.bandwidth_mbps),
    latency_ms: Number(row.latency_ms),
    active: Boolean(row.active),
    allowed_protocols: parseJsonSafe<string[]>(row.allowed_protocols_json as string, []),
    allowed_ports: parseJsonSafe<number[]>(row.allowed_ports_json as string, []),
    direction: String(row.direction ?? "bidirectional"),
    purpose: String(row.purpose ?? "service_traffic"),
    trust_level: String(row.trust_level ?? "internal"),
    policy_status: String(row.policy_status ?? "unclassified"),
    policy_rule_id: row.policy_rule_id ? Number(row.policy_rule_id) : null,
    violation_reason: row.violation_reason ? String(row.violation_reason) : null,
    is_legacy: Boolean(row.is_legacy),
    enforcement_state: String(row.enforcement_state ?? "unblocked"),
  };
}

export function registerNetworkRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, settings, eventBus } = ctx;

  app.get("/api/v1/network/nodes", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 100), 128));
    const conds: string[] = [];
    const params: Array<string | number> = [];

    if (q.node_type) {
      conds.push("n.node_type = ?");
      params.push(q.node_type);
    }
    if (q.status) {
      conds.push("n.status = ?");
      params.push(q.status);
    }
    if (q.search?.trim()) {
      const p = `%${q.search.trim().toLowerCase()}%`;
      conds.push("(LOWER(n.code) LIKE ? OR LOWER(n.name) LIKE ?)");
      params.push(p, p);
    }

    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = (db.prepare(`SELECT COUNT(*) as c FROM network_nodes n ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT n.*, s.cidr AS subnet_cidr, s.vlan_id, d.code AS department_code, d.name AS department_name
         FROM network_nodes n
         LEFT JOIN network_subnets s ON n.subnet_id = s.id
         LEFT JOIN departments d ON n.department_id = d.id
         ${where}
         ORDER BY n.tier ASC, n.id ASC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    return {
      items: nodesToOut(db, rows),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.get("/api/v1/network/nodes/:nodeId", async (req) => {
    const { nodeId } = req.params as { nodeId: string };
    const row = db
      .prepare(
        `SELECT n.*, s.cidr AS subnet_cidr, s.vlan_id, d.code AS department_code, d.name AS department_name
         FROM network_nodes n
         LEFT JOIN network_subnets s ON n.subnet_id = s.id
         LEFT JOIN departments d ON n.department_id = d.id
         WHERE n.id = ?`,
      )
      .get(Number(nodeId)) as Record<string, unknown> | undefined;
    if (!row) throw new AppHttpError(404, "Node not found");
    return nodeRowToOut(db, row);
  });

  app.get("/api/v1/network/nodes/:nodeId/intelligence", async (req) => {
    const nodeId = Number((req.params as { nodeId: string }).nodeId);
    const nodeRow = db
      .prepare(
        `SELECT n.*, s.cidr AS subnet_cidr, s.vlan_id, d.code AS department_code, d.name AS department_name
         FROM network_nodes n
         LEFT JOIN network_subnets s ON n.subnet_id = s.id
         LEFT JOIN departments d ON n.department_id = d.id
         WHERE n.id = ?`,
      )
      .get(nodeId) as Record<string, unknown> | undefined;
    if (!nodeRow) throw new AppHttpError(404, "Node not found");

    const node = nodeRowToOut(db, nodeRow);
    const conns = db
      .prepare("SELECT * FROM network_connections WHERE source_id = ? OR target_id = ?")
      .all(nodeId, nodeId) as Array<Record<string, unknown>>;

    const peerIds = Array.from(
      new Set(conns.map((c) => (Number(c.source_id) === nodeId ? Number(c.target_id) : Number(c.source_id)))),
    );
    const peerMap = new Map<number, Record<string, unknown>>();
    if (peerIds.length > 0) {
      for (const pid of peerIds) {
        const p = db.prepare("SELECT id, code, name, node_type, status, risk_score FROM network_nodes WHERE id = ?").get(pid) as
          | Record<string, unknown>
          | undefined;
        if (p) peerMap.set(pid, p);
      }
    }

    const connectedSystems = conns
      .map((c) => {
        const otherId = Number(c.source_id) === nodeId ? Number(c.target_id) : Number(c.source_id);
        const peer = peerMap.get(otherId);
        if (!peer) return null;
        return {
          id: Number(peer.id),
          code: String(peer.code),
          name: String(peer.name),
          node_type: String(peer.node_type),
          status: String(peer.status),
          risk_score: Number(peer.risk_score),
          link_type: String(c.link_type),
          active: Boolean(c.active),
        };
      })
      .filter(Boolean);

    const anomalyHistory = (
      db
        .prepare("SELECT * FROM threat_detections WHERE node_id = ? ORDER BY detected_at DESC LIMIT 25")
        .all(nodeId) as Array<Record<string, unknown>>
    ).map((d) => ({
      id: Number(d.id),
      detection_uid: String(d.detection_uid),
      detected_at: String(d.detected_at),
      anomaly_score: Number(d.anomaly_score),
      severity: String(d.severity),
      threat_category: String(d.threat_category),
      confidence: Number(d.confidence),
      model_version: String(d.model_version),
      explanation: String(d.explanation),
    }));

    const recentTelemetry = db
      .prepare(
        `SELECT event_uid, timestamp, traffic_bytes, auth_failures, packet_loss_pct, scenario_tag, synthetic_label
         FROM telemetry_events WHERE source_node_id = ? ORDER BY timestamp DESC LIMIT 25`,
      )
      .all(nodeId);

    const associatedIncidents = (
      db
        .prepare("SELECT * FROM security_incidents WHERE node_id = ? ORDER BY created_at DESC LIMIT 25")
        .all(nodeId) as Array<Record<string, unknown>>
    ).map((inc) => ({
      id: Number(inc.id),
      incident_uid: String(inc.incident_uid),
      title: String(inc.title),
      status: String(inc.status),
      severity: String(inc.severity),
      risk_score: Number(inc.risk_score),
      created_at: String(inc.created_at),
      timeline: parseJsonSafe<Array<Record<string, unknown>>>(inc.timeline_json as string, []),
    }));

    return {
      node,
      connected_systems: connectedSystems,
      anomaly_history: anomalyHistory,
      recent_telemetry: recentTelemetry,
      associated_incidents: associatedIncidents,
      potential_exposure: {
        criticality: node.criticality,
        exposure: node.exposure,
        direct_connections: conns.length,
        open_incidents: node.open_incident_count,
        confirmed_simulation_state: true,
        note: "Synthetic twin asset telemetry and exposure assessment. No production infrastructure involved.",
      },
      generated_at: utcNowIso(),
    };
  });

  app.get("/api/v1/network/connections", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 100), 500));
    const total = (db.prepare("SELECT COUNT(*) as c FROM network_connections").get() as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT c.*, s.code AS source_code, t.code AS target_code
         FROM network_connections c
         JOIN network_nodes s ON c.source_id = s.id
         JOIN network_nodes t ON c.target_id = t.id
         ORDER BY c.id ASC LIMIT ? OFFSET ?`,
      )
      .all(pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    return {
      items: rows.map(formatConnection),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.get("/api/v1/network/topology", async () => {
    const nodeRows = db
      .prepare(
        `SELECT n.*, s.cidr AS subnet_cidr, s.vlan_id, d.code AS department_code, d.name AS department_name
         FROM network_nodes n
         LEFT JOIN network_subnets s ON n.subnet_id = s.id
         LEFT JOIN departments d ON n.department_id = d.id
         ORDER BY n.tier ASC, n.id ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    const connRows = db
      .prepare(
        `SELECT c.*, s.code AS source_code, t.code AS target_code
         FROM network_connections c
         JOIN network_nodes s ON c.source_id = s.id
         JOIN network_nodes t ON c.target_id = t.id
         ORDER BY c.id ASC`,
      )
      .all() as Array<Record<string, unknown>>;

    return {
      nodes: nodesToOut(db, nodeRows),
      connections: connRows.map(formatConnection),
      generated_at: utcNowIso(),
    };
  });

  app.get("/api/v1/network/zones", async () => {
    const rows = db.prepare("SELECT * FROM network_zones ORDER BY security_level ASC, id ASC").all() as Array<Record<string, unknown>>;
    const items = rows.map((z) => ({
      id: Number(z.id),
      code: String(z.code),
      name: String(z.name),
      security_level: Number(z.security_level),
      security_tier: Number(z.security_tier),
      cidr_block: String(z.cidr_block),
      isolation_policy: String(z.isolation_policy),
      description: String(z.description),
      node_count: (db.prepare("SELECT COUNT(*) as c FROM network_nodes WHERE zone_id = ?").get(z.id as number) as { c: number }).c,
    }));
    return { items, total: items.length };
  });

  app.get("/api/v1/network/subnets", async () => {
    const rows = db
      .prepare("SELECT s.*, z.code AS zone_code FROM network_subnets s JOIN network_zones z ON s.zone_id = z.id")
      .all();
    return { items: rows, total: rows.length };
  });

  app.get("/api/v1/network/departments", async () => {
    const rows = db.prepare("SELECT * FROM departments ORDER BY id ASC").all();
    return { items: rows, total: rows.length };
  });

  app.get("/api/v1/network/topology/metadata", async () => {
    const row = db.prepare("SELECT * FROM topology_metadata ORDER BY id DESC LIMIT 1").get() as Record<string, unknown> | undefined;
    return row
      ? {
          version: String(row.version),
          seed: Number(row.seed),
          node_count: Number(row.node_count),
          connection_count: Number(row.connection_count),
          parameters: parseJsonSafe<Record<string, unknown>>(row.parameters_json as string, {}),
          created_at: String(row.created_at),
        }
      : { version: "2.0-ts", seed: 42, node_count: 0, connection_count: 0, parameters: {}, created_at: utcNowIso() };
  });

  app.get("/api/v1/network/policies", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const total = (db.prepare("SELECT COUNT(*) as c FROM segmentation_policies").get() as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT p.*, sz.code AS source_zone_code, tz.code AS target_zone_code
         FROM segmentation_policies p
         JOIN network_zones sz ON p.source_zone_id = sz.id
         JOIN network_zones tz ON p.target_zone_id = tz.id
         ORDER BY p.priority ASC LIMIT ? OFFSET ?`,
      )
      .all(pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    return {
      items: rows.map((p) => ({
        id: Number(p.id),
        rule_uid: String(p.rule_uid),
        name: String(p.name),
        source_zone_id: Number(p.source_zone_id),
        target_zone_id: Number(p.target_zone_id),
        source_zone_code: String(p.source_zone_code),
        target_zone_code: String(p.target_zone_code),
        action: String(p.action),
        allowed_protocols: parseJsonSafe<string[]>(p.allowed_protocols_json as string, []),
        allowed_ports: parseJsonSafe<number[]>(p.allowed_ports_json as string, []),
        min_trust_level: String(p.min_trust_level),
        priority: Number(p.priority),
        enabled: Boolean(p.enabled),
        description: String(p.description),
      })),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.get("/api/v1/network/segmentation/violations", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 50), 100));
    const polStatus = q.policy_status;
    const where = polStatus
      ? "WHERE c.policy_status = ?"
      : "WHERE c.policy_status IN ('prohibited', 'restricted', 'unclassified')";
    const params = polStatus ? [polStatus] : [];
    const total = (db.prepare(`SELECT COUNT(*) as c FROM network_connections c ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT c.*, s.code AS source_code, t.code AS target_code
         FROM network_connections c
         JOIN network_nodes s ON c.source_id = s.id
         JOIN network_nodes t ON c.target_id = t.id
         ${where} ORDER BY c.id ASC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    return {
      items: rows.map(formatConnection),
      pagination: paginateMeta(total, page, pageSize),
    };
  });

  app.get("/api/v1/network/reachability", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    if (!q.source || !q.destination) throw new AppHttpError(422, "source and destination parameters are required");
    return computeReachability(db, {
      source: q.source,
      destination: q.destination,
      mode: (q.mode as ReachabilityMode) ?? "effective",
      protocol: q.protocol ?? null,
      destinationPort: q.destination_port ? Number(q.destination_port) : null,
      maxHops: q.max_hops ? Number(q.max_hops) : 4,
      maxPaths: q.max_paths ? Number(q.max_paths) : 5,
    });
  });

  app.get("/api/v1/network/assets", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1));
    const pageSize = Math.max(1, Math.min(Number(q.page_size ?? 100), 128));
    const conds: string[] = [];
    const params: Array<string> = [];
    if (q.node_type) { conds.push("n.node_type = ?"); params.push(q.node_type); }
    if (q.status) { conds.push("n.status = ?"); params.push(q.status); }
    if (q.zone) { conds.push("n.zone = ?"); params.push(q.zone); }
    if (q.monitoring_level) { conds.push("n.monitoring_level = ?"); params.push(q.monitoring_level); }
    if (q.search?.trim()) {
      const p = `%${q.search.trim().toLowerCase()}%`;
      conds.push("(LOWER(n.code) LIKE ? OR LOWER(n.name) LIKE ? OR LOWER(n.synthetic_ip) LIKE ?)");
      params.push(p, p, p);
    }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const total = (db.prepare(`SELECT COUNT(*) as c FROM network_nodes n ${where}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT n.*, s.cidr AS subnet_cidr, s.vlan_id, d.code AS department_code, d.name AS department_name
         FROM network_nodes n
         LEFT JOIN network_subnets s ON n.subnet_id = s.id
         LEFT JOIN departments d ON n.department_id = d.id
         ${where} ORDER BY n.risk_score DESC, n.tier ASC, n.id ASC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, unknown>>;

    return { items: nodesToOut(db, rows), pagination: paginateMeta(total, page, pageSize) };
  });

  app.post("/api/v1/network/assets", async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = req.headers["x-analyst-token"] as string | undefined;
    const created = registerAsset(
      db,
      settings,
      eventBus,
      {
        code: String(body.code ?? ""),
        name: String(body.name ?? ""),
        node_type: (body.node_type as NodeType) ?? "server",
        zone: body.zone ? String(body.zone) : undefined,
        criticality: body.criticality !== undefined ? Number(body.criticality) : undefined,
        exposure: body.exposure !== undefined ? Number(body.exposure) : undefined,
        synthetic_ip: body.synthetic_ip ? String(body.synthetic_ip) : undefined,
        hostname: body.hostname ? String(body.hostname) : undefined,
        os_name: body.os_name ? String(body.os_name) : undefined,
        service_roles: Array.isArray(body.service_roles) ? (body.service_roles as string[]) : undefined,
        owner: body.owner ? String(body.owner) : undefined,
        monitoring_level: body.monitoring_level as MonitoringLevel | undefined,
      },
      token,
    );
    return reply.code(201).send(created);
  });

  app.patch("/api/v1/network/assets/:nodeId", async (req) => {
    const nodeId = Number((req.params as { nodeId: string }).nodeId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = req.headers["x-analyst-token"] as string | undefined;
    return updateAsset(
      db,
      settings,
      eventBus,
      nodeId,
      {
        name: body.name !== undefined ? String(body.name) : undefined,
        criticality: body.criticality !== undefined ? Number(body.criticality) : undefined,
        exposure: body.exposure !== undefined ? Number(body.exposure) : undefined,
        lifecycle_status: body.lifecycle_status !== undefined ? String(body.lifecycle_status) : undefined,
        monitoring_level: body.monitoring_level as MonitoringLevel | undefined,
        owner: body.owner !== undefined ? String(body.owner) : undefined,
        service_roles: Array.isArray(body.service_roles) ? (body.service_roles as string[]) : undefined,
      },
      token,
    );
  });

  app.get("/api/v1/network/summary", async () => getNetworkSummary(db));

  app.post("/api/v1/network/policies/evaluate", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = (body.approval_token as string | undefined) || (req.headers["x-analyst-token"] as string | undefined);
    const actor = verifyAnalystToken(token, settings);
    const src = db.prepare("SELECT id, code, zone FROM network_nodes WHERE code = ?").get(String(body.source_code ?? "")) as
      | { id: number; code: string; zone: string }
      | undefined;
    const dst = db.prepare("SELECT id, code, zone FROM network_nodes WHERE code = ?").get(String(body.destination_code ?? "")) as
      | { id: number; code: string; zone: string }
      | undefined;
    if (!src || !dst) throw new AppHttpError(404, "Source or destination node not found");

    const res = evaluatePolicy(db, {
      sourceNode: src,
      destinationNode: dst,
      protocol: body.protocol ? String(body.protocol) : null,
      destinationPort: body.destination_port ? Number(body.destination_port) : null,
    });
    if (body.persist_audit) {
      db.prepare(
        `INSERT INTO audit_logs (timestamp, actor, action, target_type, target_id, outcome, details_json)
         VALUES (?, ?, 'network.policy_evaluated', 'network_pair', ?, 'success', ?)`,
      ).run(utcNowIso(), actor, `${src.code}->${dst.code}`, JSON.stringify(res));
    }
    return { ...res, persisted_audit: Boolean(body.persist_audit) };
  });

  app.post("/api/v1/network/segmentation/classify", async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = (body.approval_token as string | undefined) || (req.headers["x-analyst-token"] as string | undefined);
    const actor = verifyAnalystToken(token, settings);
    const summary = classifyConnections(db, {
      batchSize: body.batch_size ? Number(body.batch_size) : 500,
      offset: body.offset ? Number(body.offset) : 0,
      reevaluate: Boolean(body.reevaluate),
    });
    db.prepare(
      `INSERT INTO audit_logs (timestamp, actor, action, target_type, target_id, outcome, details_json)
       VALUES (?, ?, 'network.classify_connections', 'network_connections', 'batch', 'success', ?)`,
    ).run(utcNowIso(), sanitizeText(String(body.actor ?? actor), 64, "actor"), JSON.stringify(summary));
    eventBus.publish({
      event_type: "policy",
      channel: "policy",
      source_module: "segmentation_classifier",
      entity_type: "network_connections",
      entity_id: "batch",
      payload: summary,
    }, db);
    return summary;
  });

  app.post("/api/v1/network/connections/:connId/remediate", async (req) => {
    const connId = Number((req.params as { connId: string }).connId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = (body.approval_token as string | undefined) || (req.headers["x-analyst-token"] as string | undefined);
    return applyConnectionRemediation(db, settings, eventBus, {
      connectionId: connId,
      actionType: body.action_type as "block_connection" | "restrict_connection" | "restore_connection",
      approvalToken: token,
      actor: body.actor ? String(body.actor) : undefined,
      reason: body.reason ? String(body.reason) : undefined,
      expectedEnforcementState: (body.expected_enforcement_state as EnforcementState | undefined) ?? null,
    });
  });
}
