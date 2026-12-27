import { describe, it, expect } from "vitest";
import { parseReachabilityResult } from "@/services/contracts";

describe("Phase 2B & Phase 5 API contract validators", () => {
  it("parses valid backend ReachabilityResult (backend/app/twin/reachability.py)", () => {
    const raw = {
      source_code: "NS-EPT-001",
      destination_code: "NS-DB-001",
      mode: "effective",
      reachable: true,
      max_hops_applied: 4,
      paths: [
        {
          hop_count: 2,
          node_codes: ["NS-EPT-001", "NS-SRV-002", "NS-DB-001"],
          connection_ids: [10, 22],
          edges: [],
        },
      ],
      exclusions: [],
    };
    const parsed = parseReachabilityResult(raw);
    expect(parsed.source_code).toBe("NS-EPT-001");
    expect(parsed.destination_code).toBe("NS-DB-001");
    expect(parsed.paths).toHaveLength(1);
    expect(parsed.paths[0].node_codes).toEqual(["NS-EPT-001", "NS-SRV-002", "NS-DB-001"]);
    expect(parsed.paths[0].hop_count).toBe(2);
  });

  it("handles zero paths and missing optional fields safely", () => {
    const raw = {
      source_code: null,
      destination_code: null,
      mode: "policy_compliant",
      reachable: false,
      paths: [],
    };
    const parsed = parseReachabilityResult(raw);
    expect(parsed.reachable).toBe(false);
    expect(parsed.paths).toEqual([]);
    expect(parsed.source_code).toBeNull();
  });

  it("rejects malformed reachability responses instead of crashing on .join()", () => {
    expect(() => parseReachabilityResult(null)).toThrow(/Malformed reachability/i);
    expect(() => parseReachabilityResult({ reachable: true, mode: "effective" })).toThrow(/paths/i);
    expect(() =>
      parseReachabilityResult({
        source_code: "A",
        destination_code: "B",
        mode: "effective",
        reachable: true,
        paths: [{ hop_count: 1 }], // missing node_codes
      }),
    ).toThrow(/node_codes/i);
  });
});
