import type { SqliteDb } from "../db/sqlite.js";
import type { NodeType } from "../types.js";
import { SeededRng, clamp, roundTo, utcNowIso } from "../utils/security.js";

export const NODE_COMPOSITION: ReadonlyArray<readonly [NodeType, number, number]> = [
  ["gateway", 6, 0],
  ["cloud", 14, 1],
  ["server", 28, 2],
  ["database", 24, 3],
  ["endpoint", 56, 4],
];

export const PREFIXES: Record<NodeType, string> = {
  gateway: "NS-GW",
  cloud: "NS-CLD",
  server: "NS-SRV",
  database: "NS-DB",
  endpoint: "NS-EPT",
};

export const NODE_TYPE_ZONE: Record<NodeType, string> = {
  gateway: "perimeter",
  cloud: "cloud-fabric",
  server: "core-services",
  database: "data-vault",
  endpoint: "workforce",
};

export const CRITICALITY: Record<NodeType, number> = {
  gateway: 5,
  cloud: 4,
  server: 4,
  database: 5,
  endpoint: 2,
};

export const EXPOSURE: Record<NodeType, number> = {
  gateway: 0.85,
  cloud: 0.65,
  server: 0.5,
  database: 0.35,
  endpoint: 0.4,
};

const ZONE_DEFS = [
  { code: "perimeter", name: "Perimeter DMZ", security_level: 2, cidr: "10.10.0.0/24", vlan: 10, isolation: "dmz_strict", desc: "External edge firewalls and ingress load balancers." },
  { code: "cloud-fabric", name: "Cloud Fabric", security_level: 3, cidr: "10.20.0.0/23", vlan: 20, isolation: "controlled", desc: "Elastic container and Kubernetes microservices." },
  { code: "core-services", name: "Core Compute Tier", security_level: 4, cidr: "10.30.0.0/22", vlan: 30, isolation: "restricted", desc: "Internal application servers, brokers, and identity services." },
  { code: "data-vault", name: "Data Vault", security_level: 5, cidr: "10.40.0.0/22", vlan: 40, isolation: "airgapped_tier", desc: "Restricted databases, ledgers, and sensitive storage vaults." },
  { code: "workforce", name: "Workforce Ring", security_level: 1, cidr: "10.50.0.0/21", vlan: 50, isolation: "untrusted_edge", desc: "Corporate workstations and VDI client endpoints." },
];

const DEPT_DEFS = [
  { code: "SEC", name: "Cyber Defense & SecOps", bu: "Security", owner: "SOC Operations", email: "soc@nexus.invalid", tier: 5 },
  { code: "ENG", name: "Core Platform Engineering", bu: "Technology", owner: "Platform SRE", email: "sre@nexus.invalid", tier: 4 },
  { code: "FIN", name: "Treasury & Ledger Data", bu: "Finance", owner: "Data Governance", email: "fin-data@nexus.invalid", tier: 5 },
  { code: "CORP", name: "Enterprise Workforce", bu: "Operations", owner: "IT Workplace", email: "it-ops@nexus.invalid", tier: 2 },
];

const OS_MAP: Record<NodeType, string[]> = {
  gateway: ["NexusOS Edge 4.2", "Hardened Linux 6.6"],
  cloud: ["ContainerOS Linux", "KubeNode 1.31"],
  server: ["RHEL 9.4", "Ubuntu Server 24.04"],
  database: ["Hardened Linux PG-16", "VaultOS 5.1"],
  endpoint: ["Enterprise Windows 11", "Managed macOS 15"],
};

export function seedEnterpriseTwin(db: SqliteDb, seed = 42): void {
  const rng = new SeededRng(seed);
  const now = utcNowIso();

  const existingNodes = db.prepare("SELECT COUNT(*) as c FROM network_nodes").get() as { c: number };
  if (existingNodes.c > 0) return;

  const zoneIdByCode = new Map<string, number>();
  const subnetIdByZone = new Map<string, number>();
  const deptIdByCode = new Map<string, number>();

  for (const z of ZONE_DEFS) {
    const info = db
      .prepare(
        `INSERT INTO network_zones (code, name, security_level, security_tier, cidr_block, isolation_policy, description)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(z.code, z.name, z.security_level, z.security_level, z.cidr, z.isolation, z.desc);
    const zId = Number(info.lastInsertRowid);
    zoneIdByCode.set(z.code, zId);
    const baseOctet = z.vlan;
    const subInfo = db
      .prepare(
        `INSERT INTO network_subnets (zone_id, cidr, vlan_id, name, gateway_ip, gateway_node_code)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(zId, z.cidr, z.vlan, `${z.name} Subnet`, `10.${baseOctet}.0.1`, "NS-GW-001");
    subnetIdByZone.set(z.code, Number(subInfo.lastInsertRowid));
  }

  for (const d of DEPT_DEFS) {
    const info = db
      .prepare(
        `INSERT INTO departments (code, name, business_unit, owner_name, owner_email, criticality_tier)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(d.code, d.name, d.bu, d.owner, d.email, d.tier);
    deptIdByCode.set(d.code, Number(info.lastInsertRowid));
  }

  const nodeIdsByType: Record<NodeType, number[]> = {
    gateway: [],
    cloud: [],
    server: [],
    database: [],
    endpoint: [],
  };

  for (const [nodeType, count, tier] of NODE_COMPOSITION) {
    const zoneCode = NODE_TYPE_ZONE[nodeType];
    const zoneId = zoneIdByCode.get(zoneCode) ?? null;
    const subnetId = subnetIdByZone.get(zoneCode) ?? null;
    const subnetThird = ZONE_DEFS.find((z) => z.code === zoneCode)?.vlan ?? 10;
    const deptCode =
      nodeType === "database" ? "FIN" : nodeType === "endpoint" ? "CORP" : nodeType === "gateway" ? "SEC" : "ENG";
    const deptId = deptIdByCode.get(deptCode) ?? null;
    const ownerName = DEPT_DEFS.find((d) => d.code === deptCode)?.owner ?? "Platform Ops";

    for (let i = 1; i <= count; i += 1) {
      const code = `${PREFIXES[nodeType]}-${String(i).padStart(3, "0")}`;
      const label = `${nodeType.charAt(0).toUpperCase()}${nodeType.slice(1)} Node ${String(i).padStart(3, "0")}`;
      const crit = CRITICALITY[nodeType];
      const exp = roundTo(clamp(EXPOSURE[nodeType] + rng.uniform(-0.08, 0.08), 0.1, 0.95), 2);
      const ip = `10.${subnetThird}.${Math.floor(i / 250)}.${(i % 240) + 10}`;
      const mac = `02:4E:${subnetThird.toString(16).padStart(2, "0")}:00:00:${(i % 250).toString(16).padStart(2, "0")}`.toUpperCase();
      const baseRisk = roundTo(3 + crit * 1.1 + exp * 4, 2);
      const roles =
        nodeType === "gateway"
          ? ["edge_firewall", "waf_proxy"]
          : nodeType === "cloud"
            ? ["k8s_ingress", "mesh_proxy"]
            : nodeType === "database"
              ? ["postgres_primary", "ledger_store"]
              : nodeType === "server"
                ? ["api_worker", "auth_service"]
                : ["workstation_agent"];

      const res = db
        .prepare(
          `INSERT INTO network_nodes
           (code, name, node_type, status, zone, zone_id, subnet_id, department_id, criticality, exposure,
            synthetic_ip, risk_score, tier, mac_address, hostname, os_name, service_roles_json,
            lifecycle_status, monitoring_level, compromise_indicators_json, last_telemetry_at, owner, created_at, updated_at)
           VALUES (?, ?, ?, 'healthy', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'standard', '[]', NULL, ?, ?, ?)`,
        )
        .run(
          code,
          label,
          nodeType,
          zoneCode,
          zoneId,
          subnetId,
          deptId,
          crit,
          exp,
          ip,
          baseRisk,
          tier,
          mac,
          `${code.toLowerCase()}.nexus.internal`,
          rng.pick(OS_MAP[nodeType]),
          JSON.stringify(roles),
          ownerName,
          now,
          now,
        );
      nodeIdsByType[nodeType].push(Number(res.lastInsertRowid));
    }
  }

  // Build deterministic hierarchical + mesh enterprise links
  const insertConn = db.prepare(`
    INSERT INTO network_connections
    (source_id, target_id, link_type, bandwidth_mbps, latency_ms, active,
     allowed_protocols_json, allowed_ports_json, direction, purpose, trust_level,
     policy_status, policy_rule_id, violation_reason, is_legacy, enforcement_state)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'unclassified', NULL, NULL, ?, 'unblocked')
  `);

  const edges = new Set<string>();
  const addLink = (
    src: number,
    dst: number,
    linkType: string,
    bw: number,
    protos: string[],
    ports: number[],
    trust: string,
    isLegacy = 0,
    direction = "unidirectional",
  ) => {
    if (src === dst) return;
    const key = `${src}->${dst}`;
    if (edges.has(key)) return;
    edges.add(key);
    insertConn.run(
      src,
      dst,
      linkType,
      bw,
      roundTo(rng.uniform(0.8, 6.5), 2),
      JSON.stringify(protos),
      JSON.stringify(ports),
      direction,
      `${linkType}_traffic`,
      trust,
      isLegacy,
    );
  };

  // Perimeter gateways <-> Cloud fabric & inter-gateway ring
  nodeIdsByType.gateway.forEach((gw, idx) => {
    const nextGw = nodeIdsByType.gateway[(idx + 1) % nodeIdsByType.gateway.length];
    addLink(gw, nextGw, "backbone", 40000, ["TLS", "BGP"], [443, 179], "dmz", 0, "bidirectional");
    for (let k = 0; k < 3; k += 1) {
      const cld = nodeIdsByType.cloud[(idx * 3 + k) % nodeIdsByType.cloud.length];
      addLink(gw, cld, "ingress", 10000, ["HTTPS", "TLS"], [443, 8443], "dmz");
    }
  });

  // Cloud pods -> Core Servers
  nodeIdsByType.cloud.forEach((cld, idx) => {
    for (let k = 0; k < 3; k += 1) {
      const srv = nodeIdsByType.server[(idx * 2 + k) % nodeIdsByType.server.length];
      addLink(cld, srv, "service", 10000, ["gRPC", "TLS"], [443, 8080], "internal");
    }
  });

  // Core Servers -> Data Vault databases + peer core bidirectional mesh
  nodeIdsByType.server.forEach((srv, idx) => {
    const db1 = nodeIdsByType.database[idx % nodeIdsByType.database.length];
    const db2 = nodeIdsByType.database[(idx + 5) % nodeIdsByType.database.length];
    addLink(srv, db1, "data", 10000, ["PostgreSQL", "TLS"], [5432], "privileged");
    addLink(srv, db2, "replication", 10000, ["PostgreSQL", "TLS"], [5432], "privileged");
    const peer = nodeIdsByType.server[(idx + 1) % nodeIdsByType.server.length];
    addLink(srv, peer, "mesh", 10000, ["gRPC", "HTTPS"], [443], "internal", 0, "bidirectional");
  });

  // Workforce Endpoints -> Cloud / Core Servers + intentional legacy violations to Data Vault for detection realism
  nodeIdsByType.endpoint.forEach((ept, idx) => {
    const srv = nodeIdsByType.server[idx % nodeIdsByType.server.length];
    const cld = nodeIdsByType.cloud[idx % nodeIdsByType.cloud.length];
    addLink(ept, srv, "workforce", 1000, ["HTTPS", "TLS"], [443], "internal");
    addLink(ept, cld, "workforce", 1000, ["HTTPS"], [443], "internal");
    if (idx % 14 === 0) {
      // Legacy shadow path from endpoint directly to database -> flags prohibited by segmentation policy
      const vault = nodeIdsByType.database[idx % nodeIdsByType.database.length];
      addLink(ept, vault, "legacy_direct", 1000, ["TCP", "PostgreSQL"], [5432], "untrusted", 1);
    }
  });

  const connCount = (db.prepare("SELECT COUNT(*) as c FROM network_connections").get() as { c: number }).c;
  db.prepare(
    `INSERT INTO topology_metadata (version, seed, node_count, connection_count, parameters_json, created_at)
     VALUES ('2.0-enterprise-ts', ?, 128, ?, ?, ?)`,
  ).run(seed, connCount, JSON.stringify({ seed, zones: ZONE_DEFS.length }), now);
}
