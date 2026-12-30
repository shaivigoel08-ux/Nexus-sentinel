import { analystTokenHeader, apiGet, apiPost } from "@/services/api";
import type { DashboardOverview, Phase5MLStatus, TelemetryStats } from "@/types/sentinel";
import { ConversationContextManager } from "./ConversationContextManager";
import { DoomPersonalityEngine } from "./DoomPersonalityEngine";
import type { CommandResult, InputSource, ParsedIntent } from "./types";

export interface DispatchDependencies {
  navigate: (href: string) => void;
  analystToken: string;
}

/**
 * Unified command dispatcher shared by BOTH Voice and Gesture inputs.
 * - Uses DoomPersonalityEngine for natural, data-grounded responses
 * - Uses ConversationContextManager for multi-turn entity/ordinal follow-ups
 * - Deduplicates rapid duplicate commands across inputs
 * - Preserves existing X-Analyst-Token authorization
 * - Gates consequential simulation actions behind explicit confirmation
 */
export class SharedCommandDispatcher {
  private lastKey = "";
  private lastAt = 0;
  readonly personality = new DoomPersonalityEngine();
  readonly context = new ConversationContextManager();

  private isDuplicate(key: string, now = Date.now()): boolean {
    if (this.lastKey === key && now - this.lastAt < 650) return true;
    this.lastKey = key;
    this.lastAt = now;
    return false;
  }

  resetContext() {
    this.context.reset();
  }

  async execute(
    parsed: ParsedIntent,
    source: InputSource,
    deps: DispatchDependencies,
    confirmed = false,
  ): Promise<CommandResult> {
    const key = `${parsed.intent}:${parsed.targetHref ?? ""}:${parsed.entityQuery ?? ""}:${confirmed}`;
    if (this.isDuplicate(key)) {
      return { ok: true, spokenText: "", intent: parsed.intent, source };
    }

    if (parsed.requiresConfirmation && !confirmed) {
      const prompt =
        parsed.intent === "start_simulation"
          ? "Please confirm: start the controlled cyberattack simulation inside the synthetic sandbox?"
          : "Please confirm: stop the active simulation session?";
      return {
        ok: true,
        spokenText: prompt,
        intent: parsed.intent,
        source,
        taskLabel: "Awaiting Confirmation",
        requiresConfirmation: { intent: parsed, prompt, createdAt: Date.now() },
      };
    }

    const headers = analystTokenHeader(deps.analystToken);

    try {
      switch (parsed.intent) {
        case "wake":
          this.context.recordIntent("wake");
          return { ok: true, spokenText: this.personality.awaken(), intent: "wake", source, taskLabel: "Online" };

        case "greeting":
          this.context.recordIntent("greeting");
          return { ok: true, spokenText: this.personality.greeting(), intent: "greeting", source, taskLabel: "Standing By" };

        case "listen":
          this.context.recordIntent("listen");
          return { ok: true, spokenText: this.personality.listenAck(), intent: "listen", source, taskLabel: "Listening" };

        case "stop_listening":
          this.context.recordIntent("stop_listening");
          return { ok: true, spokenText: this.personality.standby(), intent: "stop_listening", source, taskLabel: "Standby" };

        case "cancel":
          this.context.clearChoice();
          return { ok: true, spokenText: this.personality.cancelled(), intent: "cancel", source, taskLabel: "Cancelled" };

        case "navigate":
          if (parsed.targetHref) deps.navigate(parsed.targetHref);
          this.context.recordIntent("navigate", parsed.targetHref);
          return {
            ok: true,
            spokenText: this.personality.navigateAck(parsed.targetLabel ?? "Module"),
            navigateTo: parsed.targetHref,
            intent: "navigate",
            source,
            taskLabel: parsed.targetLabel,
          };

        case "system_status": {
          const ov = await apiGet<DashboardOverview>("dashboard/overview", { hours: 24 });
          this.context.recordIntent("system_status", "/");
          if (ov.recent_incidents?.length) {
            this.context.recordEntities(
              ov.recent_incidents.map((inc) => ({
                kind: "incident",
                id: String(inc.id ?? inc.node_code),
                label: inc.title,
                nodeCode: inc.node_code,
                severity: inc.severity,
                href: `/network?search=${encodeURIComponent(inc.node_code)}`,
              })),
            );
          }
          return {
            ok: true,
            spokenText: this.personality.statusReport(ov),
            intent: "system_status",
            source,
            taskLabel: "Situation Report",
          };
        }

        case "critical_incidents": {
          const ov = await apiGet<DashboardOverview>("dashboard/overview", { hours: 24 });
          deps.navigate("/incidents");
          this.context.recordIntent("critical_incidents", "/incidents");
          if (ov.recent_incidents?.length) {
            this.context.recordEntities(
              ov.recent_incidents.map((inc) => ({
                kind: "incident",
                id: String(inc.id ?? inc.node_code),
                label: inc.title,
                nodeCode: inc.node_code,
                severity: inc.severity,
                href: `/network?search=${encodeURIComponent(inc.node_code)}`,
              })),
            );
          }
          return {
            ok: true,
            spokenText: this.personality.criticalIncidents(ov),
            navigateTo: "/incidents",
            intent: "critical_incidents",
            source,
            taskLabel: "Incident Review",
          };
        }

        case "inspect_node": {
          const codeMatch = parsed.entityQuery?.match(/\b(NS-[A-Z]{2,4}-\d{2,4})\b/i);
          if (codeMatch) {
            const code = codeMatch[1].toUpperCase();
            const href = `/network?search=${encodeURIComponent(code)}`;
            deps.navigate(href);
            this.context.recordIntent("inspect_node", href);
            return {
              ok: true,
              spokenText: this.personality.inspectNode(code),
              navigateTo: href,
              intent: "inspect_node",
              source,
              taskLabel: `Inspecting ${code}`,
            };
          }

          // No explicit code — consult tracked entities or ask the user to clarify
          const ov = await apiGet<DashboardOverview>("dashboard/overview", { hours: 24 });
          const incidents = ov.recent_incidents ?? [];
          if (incidents.length === 0) {
            return {
              ok: true,
              spokenText: "I don't see any compromised nodes in the current 24-hour window.",
              intent: "inspect_node",
              source,
              taskLabel: "No Compromised Nodes",
            };
          }
          if (incidents.length === 1) {
            const only = incidents[0];
            const href = `/network?search=${encodeURIComponent(only.node_code)}`;
            deps.navigate(href);
            this.context.recordIntent("inspect_node", href);
            return {
              ok: true,
              spokenText: this.personality.inspectNode(only.node_code, only.title),
              navigateTo: href,
              intent: "inspect_node",
              source,
              taskLabel: `Inspecting ${only.node_code}`,
            };
          }
          this.context.recordEntities(
            incidents.map((inc) => ({
              kind: "node",
              id: String(inc.id ?? inc.node_code),
              label: inc.title,
              nodeCode: inc.node_code,
              severity: inc.severity,
              href: `/network?search=${encodeURIComponent(inc.node_code)}`,
            })),
          );
          this.context.askWhichEntity("node");
          return {
            ok: true,
            spokenText: `I found ${Math.min(incidents.length, 5)} flagged nodes. Which one should I inspect — the first (${incidents[0].node_code}) or the second (${incidents[1].node_code})?`,
            intent: "inspect_node",
            source,
            taskLabel: "Clarifying Node",
          };
        }

        case "select_entity": {
          const picked = this.context.resolveOrdinal(parsed.entityQuery ?? parsed.rawText);
          if (!picked) {
            return {
              ok: false,
              spokenText: "I couldn't match that selection to the active list. Try saying the first one, the second one, or the node code.",
              intent: "select_entity",
              source,
              taskLabel: "Selection Unmatched",
            };
          }
          const href = picked.href ?? (picked.nodeCode ? `/network?search=${encodeURIComponent(picked.nodeCode)}` : "/incidents");
          deps.navigate(href);
          this.context.clearChoice();
          this.context.recordIntent("inspect_node", href);
          return {
            ok: true,
            spokenText: this.personality.inspectNode(picked.nodeCode ?? picked.label, picked.label),
            navigateTo: href,
            intent: "select_entity",
            source,
            taskLabel: `Focused ${picked.nodeCode ?? picked.id}`,
          };
        }

        case "latest_detections": {
          const ov = await apiGet<DashboardOverview>("dashboard/overview", { hours: 24 });
          deps.navigate("/detection");
          this.context.recordIntent("latest_detections", "/detection");
          return {
            ok: true,
            spokenText: this.personality.detections(ov),
            navigateTo: "/detection",
            intent: "latest_detections",
            source,
            taskLabel: "Detections",
          };
        }

        case "analyze_risk": {
          const ov = await apiGet<DashboardOverview>("dashboard/overview", { hours: 24 });
          deps.navigate("/analytics");
          this.context.recordIntent("analyze_risk", "/analytics");
          return {
            ok: true,
            spokenText: this.personality.riskAnalysis(ov),
            navigateTo: "/analytics",
            intent: "analyze_risk",
            source,
            taskLabel: "Risk Analysis",
          };
        }

        case "telemetry_summary": {
          const stats = await apiGet<TelemetryStats>("telemetry/stats");
          deps.navigate("/telemetry");
          this.context.recordIntent("telemetry_summary", "/telemetry");
          return {
            ok: true,
            spokenText: this.personality.telemetrySummary(stats),
            navigateTo: "/telemetry",
            intent: "telemetry_summary",
            source,
            taskLabel: "Telemetry",
          };
        }

        case "pending_approvals": {
          const ov = await apiGet<DashboardOverview>("dashboard/overview", { hours: 24 });
          deps.navigate("/response");
          this.context.recordIntent("pending_approvals", "/response");
          return {
            ok: true,
            spokenText: this.personality.pendingApprovals(ov),
            navigateTo: "/response",
            intent: "pending_approvals",
            source,
            taskLabel: "SOAR Approvals",
          };
        }

        case "ml_status": {
          const ml = await apiGet<Phase5MLStatus>("threat-intel/ml/status", undefined, undefined, headers);
          deps.navigate("/ml-explainability");
          this.context.recordIntent("ml_status", "/ml-explainability");
          return {
            ok: true,
            spokenText: this.personality.mlStatus(ml),
            navigateTo: "/ml-explainability",
            intent: "ml_status",
            source,
            taskLabel: "ML Diagnostics",
          };
        }

        case "start_simulation": {
          await apiPost("simulation/start", {}, headers);
          deps.navigate("/simulation");
          this.context.recordIntent("start_simulation", "/simulation");
          return {
            ok: true,
            spokenText: "Controlled simulation initiated inside the synthetic sandbox.",
            navigateTo: "/simulation",
            intent: "start_simulation",
            source,
            taskLabel: "Simulation Running",
          };
        }

        case "stop_simulation": {
          await apiPost("simulation/stop", {}, headers);
          deps.navigate("/simulation");
          this.context.recordIntent("stop_simulation", "/simulation");
          return {
            ok: true,
            spokenText: "Simulation halted cleanly.",
            navigateTo: "/simulation",
            intent: "stop_simulation",
            source,
            taskLabel: "Simulation Stopped",
          };
        }

        case "ambiguous":
        case "unknown":
        default:
          return {
            ok: false,
            spokenText: parsed.clarification ?? "I didn't quite catch that. Try asking for a situation report, critical incidents, or a module to open.",
            intent: parsed.intent,
            source,
            taskLabel: "Clarification Needed",
          };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Backend request failed.";
      return {
        ok: false,
        spokenText: `Unable to complete that request: ${msg}`,
        intent: parsed.intent,
        source,
        taskLabel: "Request Error",
      };
    }
  }
}
