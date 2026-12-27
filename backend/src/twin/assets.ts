import type { Settings } from "../config.js";
import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import {
  AppHttpError,
  type MonitoringLevel,
  type NetworkNodeOut,
  type NodeStatus,
  type NodeType,
} from "../types.js";
import { parseJsonSafe, roundTo, sanitizeText, utcNowIso, verifyAnalystToken } from "../utils/security.js";

const TIERS: Record<NodeType, number> = {
  gateway: 0,
  cloud: 1,
  server: 2,
  database: 3,
  endpoint: 4,
};

export function recalculateAssetRisk(db: SqliteDb, nodeId: number): number {
  const node = db
    .prepare("SELECT id, status, criticality, exposure FROM network_nodes WHERE id = ?")
    .get(nodeId) as { id: number; status: NodeStatus; criticality: number; exposure: number } | undefined;
  if (!node) return 0;

  const inc = db
    .prepare(
      `SELECT MAX(risk_score) AS max_risk FROM security_incidents
       WHERE node_id = ? AND status IN ('open', 'investigating', 'contained')`,
    )
    .get(nodeId) as { max_risk: number | null };

  let risk: number;
  if (inc.max_risk !== null && inc.max_risk !== undefined) {
    const base = Number(inc.max_risk);
    risk =
      node.status === "isolated" || node.status === "quarantined"
        ? roundTo(Math.min(base, Math.max(18, base * 0.55)), 2)
        : roundTo(base, 2);
  } else {
    risk = roundTo(Math.min(18, 3 + node.criticality * 1.1 + node.exposure * 4), 2);
  }
  db.prepare("UPDATE network_nodes SET risk_score = ?, updated_at = ? WHERE id = ?").run(risk, utcNowIso(), nodeId);
  return risk;
}

export function applyAssetContainment(
  db: SqliteDb,
  nodeId: number,
  targetStatus: "isolated" | "quarantined" = "isolated",
): { beforeStatus: string; nodeStatus: string; disabledConnectionIds: number[] } {
  const node = db.prepare("SELECT id, status, risk_score FROM network_nodes WHERE id = ?").get(nodeId) as
    | { id: number; status: string; risk_score: number }
    | undefined;
  if (!node) throw new AppHttpError(404, "Network node not found");

  const conns = db
    .prepare("SELECT id, active FROM network_connections WHERE source_id = ? OR target_id = ?")
    .all(nodeId, nodeId) as Array<{ id: number; active: number }>;

  const disabledIds: number[] = [];
  const updConn = db.prepare("UPDATE network_connections SET active = 0, enforcement_state = 'blocked' WHERE id = ?");
  for (const c of conns) {
    if (c.active) disabledIds.push(c.id);
    updConn.run(c.id);
  }

  db.prepare("UPDATE network_nodes SET status = ?, updated_at = ? WHERE id = ?").run(targetStatus, utcNowIso(), nodeId);
  recalculateAssetRisk(db, nodeId);

  return {
    beforeStatus: node.status,
    nodeStatus: targetStatus,
    disabledConnectionIds: disabledIds,
  };
}

export function restoreAssetConnectivity(
  db: SqliteDb,
  nodeId: number,
  opts?: { connectionIds?: number[]; targetStatus?: NodeStatus },
): number {
  const targetStatus = opts?.targetStatus ?? "healthy";
  db.prepare("UPDATE network_nodes SET status = ?, updated_at = ? WHERE id = ?").run(targetStatus, utcNowIso(), nodeId);

  let restored = 0;
  if (opts?.connectionIds && opts.connectionIds.length > 0) {
    const upd = db.prepare("UPDATE network_connections SET active = 1, enforcement_state = 'unblocked' WHERE id = ?");
    for (const cid of opts.connectionIds) {
      upd.run(cid);
      restored += 1;
    }
  } else {
    const conns = db
      .prepare("SELECT id FROM network_connections WHERE source_id = ? OR target_id = ?")
      .all(nodeId, nodeId) as Array<{ id: number }>;
    const upd = db.prepare("UPDATE network_connections SET active = 1, enforcement_state = 'unblocked' WHERE id = ?");
    for (const c of conns) {
      upd.run(c.id);
      restored += 1;
    }
  }
  recalculateAssetRisk(db, nodeId);
  return restored;
}

export function nodeRowToOut(db: SqliteDb, row: Record<string, unknown>, counts?: { connMap?: Map<number, number>; incMap?: Map<number, number> }): NetworkNodeOut {
  const id = Number(row.id);
  const connCount =
    counts?.connMap?.get(id) ??
    (db.prepare("SELECT COUNT(*) as c FROM network_connections WHERE source_id = ? OR target_id = ?").get(id, id) as { c: number }).c;
  const openIncCount =
    counts?.incMap?.get(id) ??
    (
      db
        .prepare("SELECT COUNT(*) as c FROM security_incidents WHERE node_id = ? AND status IN ('open', 'investigating', 'contained')")
        .get(id) as { c: number }
    ).c;

  return {
    id,
    code: String(row.code),
    name: String(row.name),
    node_type: String(row.node_type) as NodeType,
    status: String(row.status) as NodeStatus,
    zone: String(row.zone),
    criticality: Number(row.criticality),
    exposure: Number(row.exposure),
    synthetic_ip: String(row.synthetic_ip),
    risk_score: Number(row.risk_score),
    tier: Number(row.tier),
    updated_at: String(row.updated_at),
    connection_count: connCount,
    open_incident_count: openIncCount,
    mac_address: row.mac_address ? String(row.mac_address) : null,
    hostname: row.hostname ? String(row.hostname) : null,
    os_name: row.os_name ? String(row.os_name) : null,
    service_roles: parseJsonSafe<string[]>(row.service_roles_json as string, []),
    lifecycle_status: String(row.lifecycle_status ?? "active"),
    monitoring_level: String(row.monitoring_level ?? "standard") as MonitoringLevel,
    compromise_indicators: parseJsonSafe<string[]>(row.compromise_indicators_json as string, []),
    last_telemetry_at: row.last_telemetry_at ? String(row.last_telemetry_at) : null,
    owner: row.owner ? String(row.owner) : null,
    department_code: row.department_code ? String(row.department_code) : null,
    department_name: row.department_name ? String(row.department_name) : null,
    subnet_cidr: row.subnet_cidr ? String(row.subnet_cidr) : null,
    vlan_id: row.vlan_id !== null && row.vlan_id !== undefined ? Number(row.vlan_id) : null,
  };
}

export function nodesToOut(db: SqliteDb, rows: Array<Record<string, unknown>>): NetworkNodeOut[] {
  if (rows.length === 0) return [];
  const connMap = new Map<number, number>();
  for (const r of db.prepare("SELECT source_id, target_id FROM network_connections").all() as Array<{ source_id: number; target_id: number }>) {
    connMap.set(r.source_id, (connMap.get(r.source_id) ?? 0) + 1);
    connMap.set(r.target_id, (connMap.get(r.target_id) ?? 0) + 1);
  }
  const incMap = new Map<number, number>();
  for (const r of db
    .prepare("SELECT node_id, COUNT(*) as c FROM security_incidents WHERE status IN ('open', 'investigating', 'contained') GROUP BY node_id")
    .all() as Array<{ node_id: number; c: number }>) {
    incMap.set(r.node_id, r.c);
  }
  return rows.map((row) => nodeRowToOut(db, row, { connMap, incMap }));
}

export function registerAsset(
  db: SqliteDb,
  settings: Settings,
  eventBus: SharedEventBus,
  payload: {
    code: string;
    name: string;
    node_type: NodeType;
    zone?: string;
    criticality?: number;
    exposure?: number;
    synthetic_ip?: string | null;
    hostname?: string | null;
    os_name?: string | null;
    service_roles?: string[];
    owner?: string | null;
    monitoring_level?: MonitoringLevel;
  },
  approvalToken?: string | null,
): NetworkNodeOut {
  const actor = verifyAnalystToken(approvalToken, settings);
  const code = sanitizeText(payload.code, 32, "code").toUpperCase();
  const name = sanitizeText(payload.name, 120, "name");
  if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(code)) {
    throw new AppHttpError(422, "Asset code must be uppercase alphanumeric with '-' or '_'.");
  }
  const dup = db.prepare("SELECT id FROM network_nodes WHERE code = ?").get(code);
  if (dup) throw new AppHttpError(409, `Asset code '${code}' already exists.`);

  const zone = payload.zone ?? "core-services";
  const zRow = db.prepare("SELECT id FROM network_zones WHERE code = ?").get(zone) as { id: number } | undefined;
  const subRow = zRow
    ? (db.prepare("SELECT id FROM network_subnets WHERE zone_id = ? LIMIT 1").get(zRow.id) as { id: number } | undefined)
    : undefined;

  const existingIps = new Set(
    (db.prepare("SELECT synthetic_ip FROM network_nodes").all() as Array<{ synthetic_ip: string }>).map((r) => r.synthetic_ip),
  );
  let synthIp = payload.synthetic_ip?.trim() || "";
  if (!synthIp) {
    for (let h = 20; h < 250; h += 1) {
      const cand = `10.99.0.${h}`;
      if (!existingIps.has(cand)) {
        synthIp = cand;
        break;
      }
    }
    if (!synthIp) synthIp = `10.99.1.${(existingIps.size % 240) + 10}`;
  }

  const crit = Math.max(1, Math.min(5, payload.criticality ?? 3));
  const exp = Math.max(0, Math.min(1, payload.exposure ?? 0.45));
  const tier = TIERS[payload.node_type] ?? 2;
  const now = utcNowIso();
  const risk = roundTo(Math.min(18, 3 + crit * 1.1 + exp * 4), 2);

  const info = db
    .prepare(
      `INSERT INTO network_nodes
       (code, name, node_type, status, zone, zone_id, subnet_id, criticality, exposure,
        synthetic_ip, risk_score, tier, hostname, os_name, service_roles_json,
        lifecycle_status, monitoring_level, compromise_indicators_json, owner, created_at, updated_at)
       VALUES (?, ?, ?, 'healthy', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, '[]', ?, ?, ?)`,
    )
    .run(
      code,
      name,
      payload.node_type,
      zone,
      zRow?.id ?? null,
      subRow?.id ?? null,
      crit,
      exp,
      synthIp,
      risk,
      tier,
      payload.hostname ? sanitizeText(payload.hostname, 128, "hostname") : `${code.toLowerCase()}.nexus.internal`,
      payload.os_name ? sanitizeText(payload.os_name, 64, "os_name") : "Hardened Linux",
      JSON.stringify(payload.service_roles ?? []),
      payload.monitoring_level ?? "standard",
      payload.owner ? sanitizeText(payload.owner, 120, "owner") : "Platform SecOps",
      now,
      now,
    );

  const id = Number(info.lastInsertRowid);
  // Connect asset to an anchor node in core-services/cloud-fabric so it integrates into topology
  const anchor = db
    .prepare("SELECT id FROM network_nodes WHERE node_type IN ('cloud', 'server', 'gateway') AND id != ? ORDER BY id LIMIT 1")
    .get(id) as { id: number } | undefined;
  if (anchor) {
    db.prepare(
      `INSERT INTO network_connections (source_id, target_id, link_type, bandwidth_mbps, latency_ms, active, policy_status)
       VALUES (?, ?, 'service', 10000, 1.5, 1, 'permitted')`,
    ).run(id, anchor.id);
  }

  db.prepare(
    `INSERT INTO audit_logs (timestamp, actor, action, target_type, target_id, outcome, details_json)
     VALUES (?, ?, 'asset.create', 'network_node', ?, 'success', ?)`,
  ).run(now, actor, code, JSON.stringify({ node_type: payload.node_type, zone, synthetic_ip: synthIp }));

  const row = db
    .prepare(
      `SELECT n.*, s.cidr AS subnet_cidr, s.vlan_id, d.code AS department_code, d.name AS department_name
       FROM network_nodes n
       LEFT JOIN network_subnets s ON n.subnet_id = s.id
       LEFT JOIN departments d ON n.department_id = d.id
       WHERE n.id = ?`,
    )
    .get(id) as Record<string, unknown>;

  const out = nodeRowToOut(db, row);
  eventBus.publish(
    {
      event_type: "node",
      channel: "node",
      source_module: "asset_registry",
      entity_type: "network_node",
      entity_id: code,
      payload: { action: "created", node_id: id, code, status: out.status, zone, synthetic_ip: synthIp },
    },
    db,
  );
  return out;
}

export function updateAsset(
  db: SqliteDb,
  settings: Settings,
  eventBus: SharedEventBus,
  nodeId: number,
  payload: {
    name?: string;
    criticality?: number;
    exposure?: number;
    lifecycle_status?: string;
    monitoring_level?: MonitoringLevel;
    owner?: string;
    service_roles?: string[];
  },
  approvalToken?: string | null,
): NetworkNodeOut {
  const actor = verifyAnalystToken(approvalToken, settings);
  const existing = db.prepare("SELECT * FROM network_nodes WHERE id = ?").get(nodeId) as Record<string, unknown> | undefined;
  if (!existing) throw new AppHttpError(404, "Asset not found");

  const changes: Record<string, unknown> = {};
  const name = payload.name !== undefined ? sanitizeText(payload.name, 120, "name") : String(existing.name);
  if (payload.name !== undefined) changes.name = name;
  const crit = payload.criticality !== undefined ? Math.max(1, Math.min(5, payload.criticality)) : Number(existing.criticality);
  if (payload.criticality !== undefined) changes.criticality = crit;
  const exp = payload.exposure !== undefined ? Math.max(0, Math.min(1, payload.exposure)) : Number(existing.exposure);
  if (payload.exposure !== undefined) changes.exposure = exp;
  const life = payload.lifecycle_status ?? String(existing.lifecycle_status ?? "active");
  if (payload.lifecycle_status !== undefined) changes.lifecycle_status = life;
  const mon = payload.monitoring_level ?? String(existing.monitoring_level ?? "standard");
  if (payload.monitoring_level !== undefined) changes.monitoring_level = mon;
  const owner = payload.owner !== undefined ? sanitizeText(payload.owner, 120, "owner") : (existing.owner as string | null);
  if (payload.owner !== undefined) changes.owner = owner;
  const rolesJson =
    payload.service_roles !== undefined ? JSON.stringify(payload.service_roles) : String(existing.service_roles_json ?? "[]");
  if (payload.service_roles !== undefined) changes.service_roles = payload.service_roles;

  const now = utcNowIso();
  db.prepare(
    `UPDATE network_nodes
     SET name = ?, criticality = ?, exposure = ?, lifecycle_status = ?, monitoring_level = ?, owner = ?, service_roles_json = ?, updated_at = ?
     WHERE id = ?`,
  ).run(name, crit, exp, life, mon, owner, rolesJson, now, nodeId);

  recalculateAssetRisk(db, nodeId);

  const code = String(existing.code);
  db.prepare(
    `INSERT INTO audit_logs (timestamp, actor, action, target_type, target_id, outcome, details_json)
     VALUES (?, ?, 'asset.update', 'network_node', ?, 'success', ?)`,
  ).run(now, actor, code, JSON.stringify(changes));

  const updated = db
    .prepare(
      `SELECT n.*, s.cidr AS subnet_cidr, s.vlan_id, d.code AS department_code, d.name AS department_name
       FROM network_nodes n
       LEFT JOIN network_subnets s ON n.subnet_id = s.id
       LEFT JOIN departments d ON n.department_id = d.id
       WHERE n.id = ?`,
    )
    .get(nodeId) as Record<string, unknown>;

  const out = nodeRowToOut(db, updated);
  eventBus.publish(
    {
      event_type: "node",
      channel: "node",
      source_module: "asset_registry",
      entity_type: "network_node",
      entity_id: code,
      payload: {
        action: "updated",
        node_id: nodeId,
        code,
        status: out.status,
        risk_score: out.risk_score,
        monitoring_level: out.monitoring_level,
        changes,
      },
    },
    db,
  );
  return out;
}

export function getNetworkSummary(db: SqliteDb) {
  const statusRows = db.prepare("SELECT status, COUNT(*) as c FROM network_nodes GROUP BY status").all() as Array<{ status: string; c: number }>;
  const monRows = db.prepare("SELECT monitoring_level, COUNT(*) as c FROM network_nodes GROUP BY monitoring_level").all() as Array<{ monitoring_level: string; c: number }>;
  const polRows = db.prepare("SELECT policy_status, COUNT(*) as c FROM network_connections GROUP BY policy_status").all() as Array<{ policy_status: string; c: number }>;
  const enfRows = db.prepare("SELECT enforcement_state, COUNT(*) as c FROM network_connections GROUP BY enforcement_state").all() as Array<{ enforcement_state: string; c: number }>;

  const statusMap = new Map(statusRows.map((r) => [r.status, r.c]));
  const monMap = new Map(monRows.map((r) => [r.monitoring_level, r.c]));
  const polMap = new Map(polRows.map((r) => [r.policy_status, r.c]));
  const enfMap = new Map(enfRows.map((r) => [r.enforcement_state, r.c]));

  let total = 0;
  for (const r of statusRows) total += r.c;

  return {
    total_assets: total,
    assets_by_status: {
      healthy: statusMap.get("healthy") ?? 0,
      suspicious: statusMap.get("suspicious") ?? 0,
      compromised: statusMap.get("compromised") ?? 0,
      isolated: statusMap.get("isolated") ?? 0,
      quarantined: statusMap.get("quarantined") ?? 0,
      recovering: statusMap.get("recovering") ?? 0,
    },
    monitoring_levels: {
      standard: monMap.get("standard") ?? 0,
      elevated: monMap.get("elevated") ?? 0,
    },
    connections_by_policy_status: {
      permitted: polMap.get("permitted") ?? 0,
      restricted: polMap.get("restricted") ?? 0,
      prohibited: polMap.get("prohibited") ?? 0,
      unclassified: polMap.get("unclassified") ?? 0,
    },
    connections_by_enforcement: {
      unblocked: enfMap.get("unblocked") ?? 0,
      restricted: enfMap.get("restricted") ?? 0,
      blocked: enfMap.get("blocked") ?? 0,
    },
    generated_at: utcNowIso(),
  };
}
