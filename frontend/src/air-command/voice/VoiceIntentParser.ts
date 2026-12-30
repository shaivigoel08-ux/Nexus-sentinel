import type { ParsedIntent, VoiceIntentId } from "./types";

const MODULE_ALIASES: Array<{ href: string; label: string; patterns: RegExp[] }> = [
  { href: "/", label: "Command Center", patterns: [/\b(dashboard|command center|home|main screen|overview)\b/] },
  { href: "/network", label: "Digital Twin", patterns: [/\b(network topology|topology|digital twin|network map|network nodes|3d twin)\b/] },
  { href: "/threat-intel", label: "Threat Intelligence", patterns: [/\b(threat intel|threat intelligence|iocs|indicators)\b/] },
  { href: "/intelligence", label: "AI Intelligence", patterns: [/\b(intelligence dashboard|ai intelligence|investigator|ai analyst)\b/] },
  { href: "/incidents", label: "Incident Command", patterns: [/\b(incident command|incidents page|open incidents)\b/] },
  { href: "/detection", label: "Threat Detection", patterns: [/\b(threat detection|detection engine|alerts page|open detection)\b/] },
  { href: "/telemetry", label: "Telemetry Stream", patterns: [/\b(telemetry stream|open telemetry|live telemetry)\b/] },
  { href: "/simulation", label: "Simulation Studio", patterns: [/\b(simulation studio|open simulation|simulation page)\b/] },
  { href: "/analytics", label: "Threat Analytics", patterns: [/\b(threat analytics|analytics dashboard|open analytics)\b/] },
  { href: "/ml-explainability", label: "ML Explainability", patterns: [/\b(ml explainability|model explainability|explainability)\b/] },
  { href: "/response", label: "SOAR / Response", patterns: [/\b(soar|response console|defensive response|playbooks)\b/] },
  { href: "/reports", label: "Executive Reports", patterns: [/\b(executive reports|reports|security reports)\b/] },
  { href: "/audit", label: "Audit & Ledger", patterns: [/\b(audit ledger|audit log|open audit)\b/] },
];

export interface ParserContext {
  lastIntent: VoiceIntentId | null;
  awaitingConfirmation: boolean;
  awaitingEntityChoice?: boolean;
  hasTrackedEntities?: boolean;
}

/**
 * Deterministic natural-language command parser with multi-turn follow-up context
 * and explicit ambiguity clarification (never guesses consequential actions).
 */
export function parseVoiceCommand(rawText: string, ctx: ParserContext = { lastIntent: null, awaitingConfirmation: false }): ParsedIntent {
  const cleaned = rawText.trim().toLowerCase().replace(/[.,!?]+$/g, "");
  if (!cleaned) {
    return { intent: "ambiguous", requiresConfirmation: false, confidence: 0, rawText, clarification: "I did not catch that. Please repeat your command." };
  }

  // Confirmation responses when a gated action is awaiting explicit approval
  if (ctx.awaitingConfirmation) {
    if (/^(yes|confirm|proceed|affirmative|do it|execute|go ahead)\b/.test(cleaned)) {
      return { intent: "confirm_yes", requiresConfirmation: false, confidence: 0.96, rawText };
    }
    if (/^(no|cancel|abort|stop|never mind|negative)\b/.test(cleaned)) {
      return { intent: "confirm_no", requiresConfirmation: false, confidence: 0.96, rawText };
    }
  }

  // Wake phrase & greeting (active session only)
  if (/\b(nexus[,\s]+awaken|awaken nexus|doom[,\s]+awaken)\b/.test(cleaned)) {
    return { intent: "wake", requiresConfirmation: false, confidence: 0.97, rawText };
  }
  if (/\b(are you there|hey doom|hello doom|good morning doom|good afternoon doom|good evening doom|doom online)\b/.test(cleaned)) {
    return { intent: "greeting", requiresConfirmation: false, confidence: 0.95, rawText };
  }
  if (/\b(doom[,\s]+listen|listen up|start listening)\b/.test(cleaned)) {
    return { intent: "listen", requiresConfirmation: false, confidence: 0.94, rawText };
  }

  // Stop / offline / cancel
  if (/\b(stop listening|go offline|sleep|mute microphone|disable voice|doom[,\s]+stop)\b/.test(cleaned)) {
    return { intent: "stop_listening", requiresConfirmation: false, confidence: 0.95, rawText };
  }
  if (/^(cancel|cancel that|abort|never mind|doom[,\s]+cancel that)$/.test(cleaned)) {
    return { intent: "cancel", requiresConfirmation: false, confidence: 0.95, rawText };
  }

  // Multi-turn ordinal selection ("the first one", "inspect the second one", "open NS-SRV-003")
  if (
    (ctx.awaitingEntityChoice || ctx.hasTrackedEntities) &&
    (/\b(the\s+)?(first|1st|second|2nd|third|3rd|fourth|4th|last|top)\s*(one|node|incident|asset)?\b/.test(cleaned) ||
      /\bns-[a-z]{2,4}-\d{2,4}\b/.test(cleaned))
  ) {
    return {
      intent: "select_entity",
      entityQuery: rawText.trim(),
      requiresConfirmation: false,
      confidence: 0.89,
      rawText,
    };
  }

  // Direct node inspection / zoom command
  const nodeCodeMatch = rawText.match(/\b(NS-[A-Z]{2,4}-\d{2,4})\b/i);
  if (nodeCodeMatch) {
    return {
      intent: "inspect_node",
      targetHref: `/network?search=${encodeURIComponent(nodeCodeMatch[1].toUpperCase())}`,
      targetLabel: "Digital Twin",
      entityQuery: nodeCodeMatch[1].toUpperCase(),
      requiresConfirmation: false,
      confidence: 0.94,
      rawText,
    };
  }
  if (/\b(zoom into|inspect|focus on|show me)\b.*\b(critical node|compromised node|affected node|that node)\b/.test(cleaned)) {
    return {
      intent: "inspect_node",
      targetHref: "/network",
      targetLabel: "Digital Twin",
      entityQuery: cleaned,
      requiresConfirmation: false,
      confidence: 0.88,
      rawText,
    };
  }

  // Consequential simulation actions (ALWAYS require explicit confirmation)
  if (/\b(start|run|launch|begin)\b.*\b(simulation|attack simulation|scenario)\b/.test(cleaned)) {
    return {
      intent: "start_simulation",
      targetHref: "/simulation",
      targetLabel: "Simulation Studio",
      requiresConfirmation: true,
      confidence: 0.9,
      rawText,
    };
  }
  if (/\b(stop|halt|pause|end)\b.*\b(simulation|scenario)\b/.test(cleaned)) {
    return {
      intent: "stop_simulation",
      targetHref: "/simulation",
      targetLabel: "Simulation Studio",
      requiresConfirmation: true,
      confidence: 0.9,
      rawText,
    };
  }

  // Status & live intelligence queries
  if (/\b(critical issues|critical alerts|critical incidents|any critical|identify critical|anything suspicious|find critical)\b/.test(cleaned)) {
    return { intent: "critical_incidents", targetHref: "/incidents", targetLabel: "Incident Command", requiresConfirmation: false, confidence: 0.93, rawText };
  }
  if (/\b(latest detections|recent detections|show detections|what was detected|recent alerts)\b/.test(cleaned)) {
    return { intent: "latest_detections", targetHref: "/detection", targetLabel: "Threat Detection", requiresConfirmation: false, confidence: 0.92, rawText };
  }
  if (/\b(analyze|assess|check)\b.*\b(risk|exposure|threat level)\b/.test(cleaned) || /\brisk (level|score|summary)\b/.test(cleaned)) {
    return { intent: "analyze_risk", targetHref: "/analytics", targetLabel: "Threat Analytics", requiresConfirmation: false, confidence: 0.91, rawText };
  }
  if (/\b(telemetry summary|latest telemetry|system telemetry|event count|summarize.*telemetry)\b/.test(cleaned)) {
    return { intent: "telemetry_summary", targetHref: "/telemetry", targetLabel: "Telemetry Stream", requiresConfirmation: false, confidence: 0.91, rawText };
  }
  if (/\b(pending approvals|approval queue|soar status|automation status)\b/.test(cleaned)) {
    return { intent: "pending_approvals", targetHref: "/response", targetLabel: "SOAR / Response", requiresConfirmation: false, confidence: 0.9, rawText };
  }
  if (/\b(ml status|model status|active model|ml model)\b/.test(cleaned)) {
    return { intent: "ml_status", targetHref: "/ml-explainability", targetLabel: "ML Explainability", requiresConfirmation: false, confidence: 0.9, rawText };
  }
  if (/\b(system status|current status|network status|overall status|how is the system|status report|situation report|what'?s happening)\b/.test(cleaned)) {
    return { intent: "system_status", targetHref: "/", targetLabel: "Command Center", requiresConfirmation: false, confidence: 0.93, rawText };
  }

  // Contextual follow-up support (e.g., "any issues?" after status query)
  if (ctx.lastIntent === "system_status" && /\b(any issues|anything else|details|findings|suspicious)\b/.test(cleaned)) {
    return { intent: "critical_incidents", targetHref: "/incidents", targetLabel: "Incident Command", requiresConfirmation: false, confidence: 0.84, rawText };
  }

  // Module navigation
  for (const mod of MODULE_ALIASES) {
    if (mod.patterns.some((re) => re.test(cleaned))) {
      return {
        intent: "navigate",
        targetHref: mod.href,
        targetLabel: mod.label,
        requiresConfirmation: false,
        confidence: 0.9,
        rawText,
      };
    }
  }

  // Ambiguous short command
  if (cleaned.split(/\s+/).length <= 2) {
    return {
      intent: "ambiguous",
      requiresConfirmation: false,
      confidence: 0.3,
      rawText,
      clarification: `Command "${rawText.trim()}" is ambiguous. Try "system status", "show network topology", or "critical incidents".`,
    };
  }

  return {
    intent: "unknown",
    requiresConfirmation: false,
    confidence: 0.2,
    rawText,
    clarification: "I didn't recognize that command. Ask for system status, critical incidents, telemetry summary, risk level, or a module to open.",
  };
}
