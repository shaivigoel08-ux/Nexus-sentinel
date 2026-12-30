import { describe, expect, it } from "vitest";
import { parseVoiceCommand } from "@/air-command/voice/VoiceIntentParser";
import { SharedCommandDispatcher } from "@/air-command/voice/SharedCommandDispatcher";
import { ConversationContextManager } from "@/air-command/voice/ConversationContextManager";
import { DoomPersonalityEngine } from "@/air-command/voice/DoomPersonalityEngine";

describe("DOOM INTELLIGENCE voice parser & dispatcher", () => {
  it("parses wake phrase, greeting, navigation, and live intelligence intents", () => {
    expect(parseVoiceCommand("Nexus, awaken.").intent).toBe("wake");
    expect(parseVoiceCommand("Doom, are you there?").intent).toBe("greeting");
    expect(parseVoiceCommand("Doom, listen.").intent).toBe("listen");
    expect(parseVoiceCommand("Show me the network topology").targetHref).toBe("/network");
    expect(parseVoiceCommand("Give me a situation report").intent).toBe("system_status");
    expect(parseVoiceCommand("Anything suspicious?").intent).toBe("critical_incidents");
    expect(parseVoiceCommand("Show the latest detections").intent).toBe("latest_detections");
    expect(parseVoiceCommand("Analyze the network risk").intent).toBe("analyze_risk");
    expect(parseVoiceCommand("Summarize today's telemetry").intent).toBe("telemetry_summary");
    expect(parseVoiceCommand("Zoom into NS-SRV-003").targetHref).toBe("/network?search=NS-SRV-003");
    expect(parseVoiceCommand("Go offline").intent).toBe("stop_listening");
  });

  it("supports contextual follow-up, ordinal entity selection, and confirmation gating", () => {
    expect(parseVoiceCommand("Any issues?", { lastIntent: "system_status", awaitingConfirmation: false }).intent).toBe(
      "critical_incidents",
    );
    expect(
      parseVoiceCommand("The first one", {
        lastIntent: "inspect_node",
        awaitingConfirmation: false,
        awaitingEntityChoice: true,
        hasTrackedEntities: true,
      }).intent,
    ).toBe("select_entity");

    const sim = parseVoiceCommand("Start simulation");
    expect(sim.intent).toBe("start_simulation");
    expect(sim.requiresConfirmation).toBe(true);
    expect(parseVoiceCommand("yes", { lastIntent: "start_simulation", awaitingConfirmation: true }).intent).toBe(
      "confirm_yes",
    );
    expect(parseVoiceCommand("no", { lastIntent: "start_simulation", awaitingConfirmation: true }).intent).toBe(
      "confirm_no",
    );
  });

  it("resolves ordinal references deterministically in ConversationContextManager", () => {
    const ctx = new ConversationContextManager();
    ctx.recordEntities([
      { kind: "node", id: "1", label: "Compromised endpoint", nodeCode: "NS-EPT-014", href: "/network?search=NS-EPT-014" },
      { kind: "node", id: "2", label: "Suspicious auth", nodeCode: "NS-SRV-003", href: "/network?search=NS-SRV-003" },
    ]);
    expect(ctx.resolveOrdinal("the first one")?.nodeCode).toBe("NS-EPT-014");
    expect(ctx.resolveOrdinal("second")?.nodeCode).toBe("NS-SRV-003");
    expect(ctx.resolveOrdinal("NS-SRV-003")?.nodeCode).toBe("NS-SRV-003");
    ctx.reset();
    expect(ctx.resolveOrdinal("first")).toBeNull();
  });

  it("generates grounded responses in DoomPersonalityEngine", () => {
    const p = new DoomPersonalityEngine();
    expect(p.awaken()).toContain("DOOM Intelligence online");
    expect(p.inspectNode("NS-EPT-014")).toContain("NS-EPT-014");
    expect(p.proactiveAlert("Critical intrusion", "CRITICAL")).toContain("Critical intrusion");
  });

  it("asks for clarification on ambiguous commands", () => {
    const res = parseVoiceCommand("status");
    expect(res.intent).toBe("ambiguous");
    expect(res.clarification).toBeTruthy();
  });

  it("gates start_simulation behind explicit confirmation in SharedCommandDispatcher", async () => {
    const dispatcher = new SharedCommandDispatcher();
    const parsed = parseVoiceCommand("Start simulation");
    const gated = await dispatcher.execute(parsed, "voice", { navigate: () => {}, analystToken: "" }, false);
    expect(gated.requiresConfirmation).toBeTruthy();
    expect(gated.intent).toBe("start_simulation");
  });
});
