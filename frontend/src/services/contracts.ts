import type { ReachabilityPath, ReachabilityResult } from "@/types/sentinel";

/**
 * Runtime validator for GET /api/v1/network/reachability
 * Matches backend/app/twin/reachability.py ReachabilityResult.to_dict().
 */
export function parseReachabilityResult(raw: unknown): ReachabilityResult {
  if (!raw || typeof raw !== "object") {
    throw new Error("Malformed reachability response: expected an object.");
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.reachable !== "boolean" || typeof obj.mode !== "string") {
    throw new Error("Malformed reachability response: missing required fields.");
  }
  if (!Array.isArray(obj.paths)) {
    throw new Error("Malformed reachability response: 'paths' must be an array.");
  }

  const paths: ReachabilityPath[] = obj.paths.map((item) => {
    if (!item || typeof item !== "object") {
      throw new Error("Malformed reachability path entry.");
    }
    const p = item as Record<string, unknown>;
    if (!Array.isArray(p.node_codes) || typeof p.hop_count !== "number" || !Number.isFinite(p.hop_count)) {
      throw new Error("Malformed reachability path: expected 'node_codes' array and numeric 'hop_count'.");
    }
    return {
      hop_count: p.hop_count,
      node_codes: p.node_codes.map((c) => String(c)),
      connection_ids: Array.isArray(p.connection_ids) ? (p.connection_ids as number[]) : undefined,
      edges: Array.isArray(p.edges) ? (p.edges as Array<Record<string, unknown>>) : undefined,
    };
  });

  return {
    source_code: typeof obj.source_code === "string" ? obj.source_code : null,
    destination_code: typeof obj.destination_code === "string" ? obj.destination_code : null,
    mode: obj.mode as ReachabilityResult["mode"],
    reachable: obj.reachable,
    max_hops_applied: typeof obj.max_hops_applied === "number" ? obj.max_hops_applied : undefined,
    paths,
    exclusions: Array.isArray(obj.exclusions) ? (obj.exclusions as Array<Record<string, unknown>>) : undefined,
  };
}
