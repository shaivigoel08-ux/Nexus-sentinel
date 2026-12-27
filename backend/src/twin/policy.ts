import type { SqliteDb } from "../db/sqlite.js";
import type { PolicyAction, PolicyStatus } from "../types.js";
import { parseJsonSafe, utcNowIso } from "../utils/security.js";

const DEFAULT_POLICIES: Array<{
  uid: string;
  name: string;
  srcZone: string;
  dstZone: string;
  action: PolicyAction;
  protocols: string[];
  ports: number[];
  minTrust: string;
  priority: number;
  desc: string;
}> = [
  {
    uid: "POL-001",
    name: "Deny Direct Workforce to Data Vault",
    srcZone: "workforce",
    dstZone: "data-vault",
    action: "deny",
    protocols: [],
    ports: [],
    minTrust: "privileged",
    priority: 10,
    desc: "Blocks direct endpoint access to restricted databases.",
  },
  {
    uid: "POL-002",
    name: "Deny Perimeter to Data Vault",
    srcZone: "perimeter",
    dstZone: "data-vault",
    action: "deny",
    protocols: [],
    ports: [],
    minTrust: "privileged",
    priority: 15,
    desc: "Enforces multi-tier isolation between edge DMZ and database storage.",
  },
  {
    uid: "POL-003",
    name: "Permit Core Services to Data Vault DB",
    srcZone: "core-services",
    dstZone: "data-vault",
    action: "allow",
    protocols: ["PostgreSQL", "TLS"],
    ports: [5432, 443],
    minTrust: "privileged",
    priority: 20,
    desc: "Permits authenticated TLS database queries from application servers.",
  },
  {
    uid: "POL-004",
    name: "Permit Perimeter to Cloud Ingress",
    srcZone: "perimeter",
    dstZone: "cloud-fabric",
    action: "allow",
    protocols: ["HTTPS", "TLS"],
    ports: [443, 8443],
    minTrust: "dmz",
    priority: 25,
    desc: "Permits TLS ingress traffic from perimeter gateways to cloud fabric.",
  },
  {
    uid: "POL-005",
    name: "Permit Cloud Fabric to Core Services",
    srcZone: "cloud-fabric",
    dstZone: "core-services",
    action: "allow",
    protocols: ["gRPC", "TLS", "HTTPS"],
    ports: [443, 8080],
    minTrust: "internal",
    priority: 30,
    desc: "Permits internal mesh RPCs between cloud workloads and core servers.",
  },
  {
    uid: "POL-006",
    name: "Restrict Workforce to Cloud Fabric",
    srcZone: "workforce",
    dstZone: "cloud-fabric",
    action: "restrict",
    protocols: ["HTTPS"],
    ports: [443],
    minTrust: "internal",
    priority: 40,
    desc: "Requires HTTPS-only access from workforce endpoints into cloud apps.",
  },
];

export function ensureDefaultPolicies(db: SqliteDb): void {
  const existing = db.prepare("SELECT COUNT(*) as c FROM segmentation_policies").get() as { c: number };
  if (existing.c > 0) return;

  const zones = db.prepare("SELECT id, code FROM network_zones").all() as Array<{ id: number; code: string }>;
  const zoneByCode = new Map(zones.map((z) => [z.code, z.id]));

  const stmt = db.prepare(`
    INSERT INTO segmentation_policies
    (rule_uid, name, source_zone_id, target_zone_id, action, allowed_protocols_json, allowed_ports_json, min_trust_level, priority, enabled, description)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  for (const pol of DEFAULT_POLICIES) {
    const srcId = zoneByCode.get(pol.srcZone);
    const dstId = zoneByCode.get(pol.dstZone);
    if (!srcId || !dstId) continue;
    stmt.run(
      pol.uid,
      pol.name,
      srcId,
      dstId,
      pol.action,
      JSON.stringify(pol.protocols),
      JSON.stringify(pol.ports),
      pol.minTrust,
      pol.priority,
      pol.desc,
    );
  }
}

export interface PolicyEvaluationResult {
  source_code: string;
  destination_code: string;
  source_zone: string;
  destination_zone: string;
  policy_status: PolicyStatus;
  matched_rule_uid: string | null;
  matched_rule_id: number | null;
  reason: string;
  evaluated_at: string;
}

export function evaluatePolicy(
  db: SqliteDb,
  params: {
    sourceNode: { id: number; code: string; zone: string };
    destinationNode: { id: number; code: string; zone: string };
    protocol?: string | null;
    destinationPort?: number | null;
  },
): PolicyEvaluationResult {
  const { sourceNode, destinationNode, protocol, destinationPort } = params;
  const now = utcNowIso();

  if (sourceNode.zone === destinationNode.zone) {
    return {
      source_code: sourceNode.code,
      destination_code: destinationNode.code,
      source_zone: sourceNode.zone,
      destination_zone: destinationNode.zone,
      policy_status: "permitted",
      matched_rule_uid: null,
      matched_rule_id: null,
      reason: `Intra-zone communication inside '${sourceNode.zone}' permitted by default baseline.`,
      evaluated_at: now,
    };
  }

  const rules = db
    .prepare(
      `SELECT p.*, sz.code AS src_zone_code, tz.code AS dst_zone_code
       FROM segmentation_policies p
       JOIN network_zones sz ON p.source_zone_id = sz.id
       JOIN network_zones tz ON p.target_zone_id = tz.id
       WHERE p.enabled = 1 AND sz.code = ? AND tz.code = ?
       ORDER BY p.priority ASC`,
    )
    .all(sourceNode.zone, destinationNode.zone) as Array<{
    id: number;
    rule_uid: string;
    name: string;
    action: PolicyAction;
    allowed_protocols_json: string;
    allowed_ports_json: string;
  }>;

  if (rules.length === 0) {
    return {
      source_code: sourceNode.code,
      destination_code: destinationNode.code,
      source_zone: sourceNode.zone,
      destination_zone: destinationNode.zone,
      policy_status: "permitted",
      matched_rule_uid: null,
      matched_rule_id: null,
      reason: `No restrictive boundary rule blocking ${sourceNode.zone} -> ${destinationNode.zone}.`,
      evaluated_at: now,
    };
  }

  const rule = rules[0];
  const allowedProtos = parseJsonSafe<string[]>(rule.allowed_protocols_json, []);
  const allowedPorts = parseJsonSafe<number[]>(rule.allowed_ports_json, []);

  if (rule.action === "deny") {
    return {
      source_code: sourceNode.code,
      destination_code: destinationNode.code,
      source_zone: sourceNode.zone,
      destination_zone: destinationNode.zone,
      policy_status: "prohibited",
      matched_rule_uid: rule.rule_uid,
      matched_rule_id: rule.id,
      reason: `Prohibited by policy ${rule.rule_uid} (${rule.name}).`,
      evaluated_at: now,
    };
  }

  const protoMismatch =
    protocol && allowedProtos.length > 0 && !allowedProtos.some((p) => p.toLowerCase() === protocol.toLowerCase());
  const portMismatch =
    destinationPort !== null &&
    destinationPort !== undefined &&
    allowedPorts.length > 0 &&
    !allowedPorts.includes(destinationPort);

  if (protoMismatch || portMismatch) {
    return {
      source_code: sourceNode.code,
      destination_code: destinationNode.code,
      source_zone: sourceNode.zone,
      destination_zone: destinationNode.zone,
      policy_status: "restricted",
      matched_rule_uid: rule.rule_uid,
      matched_rule_id: rule.id,
      reason: `Protocol/port outside ${rule.rule_uid} allowlist (${allowedProtos.join(",")}:${allowedPorts.join(",")}).`,
      evaluated_at: now,
    };
  }

  const status: PolicyStatus = rule.action === "restrict" ? "restricted" : "permitted";
  return {
    source_code: sourceNode.code,
    destination_code: destinationNode.code,
    source_zone: sourceNode.zone,
    destination_zone: destinationNode.zone,
    policy_status: status,
    matched_rule_uid: rule.rule_uid,
    matched_rule_id: rule.id,
    reason: `Matched ${rule.rule_uid} (${rule.name}).`,
    evaluated_at: now,
  };
}

export function classifyConnections(
  db: SqliteDb,
  opts?: { batchSize?: number; offset?: number; reevaluate?: boolean },
) {
  const batchSize = Math.max(1, Math.min(opts?.batchSize ?? 500, 1000));
  const offset = Math.max(0, opts?.offset ?? 0);

  const nodes = db
    .prepare("SELECT id, code, zone FROM network_nodes")
    .all() as Array<{ id: number; code: string; zone: string }>;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const whereClause = opts?.reevaluate ? "" : "WHERE policy_status = 'unclassified'";
  const conns = db
    .prepare(
      `SELECT id, source_id, target_id, allowed_protocols_json, allowed_ports_json, is_legacy
       FROM network_connections ${whereClause}
       ORDER BY id ASC LIMIT ? OFFSET ?`,
    )
    .all(batchSize, offset) as Array<{
    id: number;
    source_id: number;
    target_id: number;
    allowed_protocols_json: string;
    allowed_ports_json: string;
    is_legacy: number;
  }>;

  const upd = db.prepare(
    "UPDATE network_connections SET policy_status = ?, policy_rule_id = ?, violation_reason = ? WHERE id = ?",
  );

  let permitted = 0;
  let restricted = 0;
  let prohibited = 0;
  let unclassified = 0;

  for (const c of conns) {
    const src = nodeById.get(c.source_id);
    const dst = nodeById.get(c.target_id);
    if (!src || !dst) {
      unclassified += 1;
      continue;
    }
    const protos = parseJsonSafe<string[]>(c.allowed_protocols_json, []);
    const ports = parseJsonSafe<number[]>(c.allowed_ports_json, []);
    const evalRes = evaluatePolicy(db, {
      sourceNode: src,
      destinationNode: dst,
      protocol: protos[0] ?? null,
      destinationPort: ports[0] ?? null,
    });
    const reason =
      evalRes.policy_status === "prohibited" || evalRes.policy_status === "restricted"
        ? c.is_legacy
          ? `Legacy path violation: ${evalRes.reason}`
          : evalRes.reason
        : null;

    upd.run(evalRes.policy_status, evalRes.matched_rule_id, reason, c.id);
    if (evalRes.policy_status === "permitted") permitted += 1;
    else if (evalRes.policy_status === "restricted") restricted += 1;
    else if (evalRes.policy_status === "prohibited") prohibited += 1;
    else unclassified += 1;
  }

  return {
    total_evaluated: conns.length,
    permitted,
    restricted,
    prohibited,
    unclassified,
  };
}
