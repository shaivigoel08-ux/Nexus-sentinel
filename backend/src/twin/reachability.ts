import type { SqliteDb } from "../db/sqlite.js";
import { AppHttpError } from "../types.js";
import { parseJsonSafe } from "../utils/security.js";

export type ReachabilityMode = "effective" | "permitted_only" | "policy_compliant";

export interface ReachabilityPath {
  hop_count: number;
  node_codes: string[];
  connection_ids: number[];
  edges: Array<{
    connection_id: number;
    source_code: string;
    target_code: string;
    policy_status: string;
    enforcement_state: string;
  }>;
}

export interface ReachabilityResult {
  source_code: string;
  destination_code: string;
  mode: ReachabilityMode;
  reachable: boolean;
  max_hops_applied: number;
  paths: ReachabilityPath[];
  exclusions: string[];
}

export function computeReachability(
  db: SqliteDb,
  params: {
    source: string;
    destination: string;
    mode?: ReachabilityMode;
    protocol?: string | null;
    destinationPort?: number | null;
    maxHops?: number;
    maxPaths?: number;
  },
): ReachabilityResult {
  const mode = params.mode ?? "effective";
  const maxHops = Math.max(1, Math.min(params.maxHops ?? 4, 6));
  const maxPaths = Math.max(1, Math.min(params.maxPaths ?? 5, 20));

  const nodes = db
    .prepare("SELECT id, code, status FROM network_nodes")
    .all() as Array<{ id: number; code: string; status: string }>;
  const nodeByCode = new Map(nodes.map((n) => [n.code, n]));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const srcNode = nodeByCode.get(params.source.trim());
  const dstNode = nodeByCode.get(params.destination.trim());
  if (!srcNode || !dstNode) {
    throw new AppHttpError(404, "Source or destination node not found");
  }

  const exclusions: string[] = [];
  if (srcNode.status === "isolated" || srcNode.status === "quarantined") {
    exclusions.push(`Source node ${srcNode.code} is ${srcNode.status}`);
  }
  if (dstNode.status === "isolated" || dstNode.status === "quarantined") {
    exclusions.push(`Destination node ${dstNode.code} is ${dstNode.status}`);
  }
  if (exclusions.length > 0) {
    return {
      source_code: srcNode.code,
      destination_code: dstNode.code,
      mode,
      reachable: false,
      max_hops_applied: maxHops,
      paths: [],
      exclusions,
    };
  }

  const conns = db
    .prepare(
      `SELECT id, source_id, target_id, active, direction, allowed_protocols_json, allowed_ports_json, policy_status, enforcement_state
       FROM network_connections`,
    )
    .all() as Array<{
    id: number;
    source_id: number;
    target_id: number;
    active: number;
    direction: string;
    allowed_protocols_json: string;
    allowed_ports_json: string;
    policy_status: string;
    enforcement_state: string;
  }>;

  const adj = new Map<number, Array<{ id: number; target_id: number; policy_status: string; enforcement_state: string }>>();
  for (const c of conns) {
    if (!c.active || c.enforcement_state === "blocked") continue;
    const s = nodeById.get(c.source_id);
    const t = nodeById.get(c.target_id);
    if (!s || !t) continue;
    if (s.status === "isolated" || s.status === "quarantined" || t.status === "isolated" || t.status === "quarantined") {
      continue;
    }
    if (mode === "permitted_only" && c.policy_status !== "permitted") continue;
    if (mode === "policy_compliant" && c.policy_status === "prohibited") continue;

    if (params.protocol) {
      const protos = parseJsonSafe<string[]>(c.allowed_protocols_json, []);
      if (protos.length > 0 && !protos.some((p) => p.toLowerCase() === params.protocol!.toLowerCase())) {
        continue;
      }
    }
    if (params.destinationPort !== null && params.destinationPort !== undefined) {
      const ports = parseJsonSafe<number[]>(c.allowed_ports_json, []);
      if (ports.length > 0 && !ports.includes(params.destinationPort)) continue;
    }

    const list = adj.get(c.source_id) ?? [];
    list.push({ id: c.id, target_id: c.target_id, policy_status: c.policy_status, enforcement_state: c.enforcement_state });
    adj.set(c.source_id, list);

    if (c.direction === "bidirectional") {
      const rev = adj.get(c.target_id) ?? [];
      rev.push({ id: c.id, target_id: c.source_id, policy_status: c.policy_status, enforcement_state: c.enforcement_state });
      adj.set(c.target_id, rev);
    }
  }

  // BFS for shortest distinct paths up to maxPaths and maxHops
  const foundPaths: ReachabilityPath[] = [];
  const queue: Array<{
    nodeId: number;
    visited: Set<number>;
    codes: string[];
    connIds: number[];
    edges: ReachabilityPath["edges"];
  }> = [
    {
      nodeId: srcNode.id,
      visited: new Set([srcNode.id]),
      codes: [srcNode.code],
      connIds: [],
      edges: [],
    },
  ];

  while (queue.length > 0 && foundPaths.length < maxPaths) {
    const cur = queue.shift()!;
    if (cur.connIds.length >= maxHops) continue;

    for (const edge of adj.get(cur.nodeId) ?? []) {
      if (cur.visited.has(edge.target_id)) continue;
      const targetNode = nodeById.get(edge.target_id);
      if (!targetNode) continue;

      const nextCodes = [...cur.codes, targetNode.code];
      const nextConnIds = [...cur.connIds, edge.id];
      const nextEdges = [
        ...cur.edges,
        {
          connection_id: edge.id,
          source_code: cur.codes[cur.codes.length - 1],
          target_code: targetNode.code,
          policy_status: edge.policy_status,
          enforcement_state: edge.enforcement_state,
        },
      ];

      if (edge.target_id === dstNode.id) {
        foundPaths.push({
          hop_count: nextConnIds.length,
          node_codes: nextCodes,
          connection_ids: nextConnIds,
          edges: nextEdges,
        });
        if (foundPaths.length >= maxPaths) break;
      } else {
        const nextVisited = new Set(cur.visited);
        nextVisited.add(edge.target_id);
        queue.push({
          nodeId: edge.target_id,
          visited: nextVisited,
          codes: nextCodes,
          connIds: nextConnIds,
          edges: nextEdges,
        });
      }
    }
  }

  return {
    source_code: srcNode.code,
    destination_code: dstNode.code,
    mode,
    reachable: foundPaths.length > 0,
    max_hops_applied: maxHops,
    paths: foundPaths,
    exclusions,
  };
}
