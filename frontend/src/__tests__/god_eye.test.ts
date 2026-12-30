import { describe, expect, it } from "vitest";
import { GOD_EYE_ACT_ORDER, getNextAct } from "@/cinematic/GodEyeMasterController";
import { normalizeSpokenAccessCode } from "@/cinematic/OperatorAuthTerminal";

describe("PROJECT GOD EYE master sequence & operator auth", () => {
  it("executes ACT 01 -> ACT 02 -> ACT 03 -> ACT 04 -> done in exact order", () => {
    expect(GOD_EYE_ACT_ORDER).toEqual(["act1", "act2", "act3", "act4"]);
    expect(getNextAct("act1")).toBe("act2");
    expect(getNextAct("act2")).toBe("act3");
    expect(getNextAct("act3")).toBe("act4");
    expect(getNextAct("act4")).toBe("done");
  });

  it("normalizes spoken NATO/digit access code dictation cleanly", () => {
    expect(normalizeSpokenAccessCode("alpha seven dash two nine")).toBe("A7-29");
    expect(normalizeSpokenAccessCode("nexus zero one")).toBe("NEXUS01");
  });
});
