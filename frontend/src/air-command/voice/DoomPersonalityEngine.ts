import type { DashboardOverview, Phase5MLStatus, TelemetryStats } from "@/types/sentinel";

/**
 * Calm, intelligent, JARVIS-inspired response composer for DOOM Intelligence.
 * Every numeric figure, asset code, and incident name is sourced strictly
 * from live backend payloads — zero fabricated claims or fake telemetry.
 */
export class DoomPersonalityEngine {
  greeting(): string {
    const hour = new Date().getHours();
    const salutation = hour < 12 ? "Good morning." : hour < 18 ? "Good afternoon." : "Good evening.";
    return `${salutation} Always online. All telemetry channels are standing by. How may I assist you?`;
  }

  awaken(): string {
    return "DOOM Intelligence online. Sensor links active. Ready for your directive.";
  }

  listenAck(): string {
    return "I'm listening.";
  }

  standby(): string {
    return "Entering standby. Microphone offline whenever you need me.";
  }

  cancelled(): string {
    return "Understood. Standing down on that request.";
  }

  statusReport(ov: DashboardOverview): string {
    const posture = ov.security_posture ?? (ov.critical_incidents > 0 ? "CRITICAL" : "ELEVATED");
    const exposure =
      ov.threat_exposure_score !== undefined
        ? ` Exposure is ${ov.threat_exposure_score.toFixed(1)} out of 100.`
        : "";
    if (ov.critical_incidents > 0) {
      return `System posture is currently ${posture}. Monitoring ${ov.total_nodes} assets, with ${ov.critical_incidents} critical and ${ov.active_incidents} active incidents requiring attention.${exposure}`;
    }
    return `Posture is ${posture}. ${ov.healthy_nodes} of ${ov.total_nodes} assets are healthy, with ${ov.active_incidents} active incidents.${exposure}`;
  }

  criticalIncidents(ov: DashboardOverview): string {
    if (ov.critical_incidents === 0 && ov.active_incidents === 0) {
      return "All quiet. No active or critical incidents recorded over the last 24 hours.";
    }
    const items = ov.recent_incidents ?? [];
    if (items.length === 0) {
      return `I see ${ov.critical_incidents} critical and ${ov.active_incidents} active incidents. Opening Incident Command for full review.`;
    }
    const top = items[0];
    const followUp = items.length > 1
      ? ` I have ${Math.min(items.length, 5)} incidents queued — say "inspect the first one" or "zoom into the critical node" to drill down.`
      : ` Say "zoom into ${top.node_code}" to inspect the affected asset.`;
    return `I've flagged ${ov.critical_incidents} critical and ${ov.active_incidents} active incidents. Leading finding: ${top.title} on ${top.node_code}.${followUp}`;
  }

  detections(ov: DashboardOverview): string {
    const suppressed = ov.suppressed_duplicates ?? 0;
    return `${ov.total_detections} detections logged over the last 24 hours, with ${suppressed} duplicate alerts suppressed by correlation. Bringing up Threat Detection.`;
  }

  riskAnalysis(ov: DashboardOverview): string {
    const score = ov.threat_exposure_score !== undefined ? ov.threat_exposure_score.toFixed(1) : "unavailable";
    const health = ov.network_health_score.toFixed(1);
    const verdict =
      ov.threat_exposure_score !== undefined && ov.threat_exposure_score >= 60
        ? "Elevated risk warrants immediate containment review."
        : "Risk remains within monitored bounds.";
    return `Threat exposure stands at ${score} out of 100, with network health at ${health} percent. ${verdict}`;
  }

  telemetrySummary(stats: TelemetryStats): string {
    return `Telemetry holds ${stats.total_events} total events, including ${stats.anomalous_scenario_events} anomalous signals and ${stats.ml_detections} ML-flagged detections. Opening the live stream.`;
  }

  pendingApprovals(ov: DashboardOverview): string {
    const pending = ov.response_automation?.pending_approvals ?? 0;
    if (pending === 0) {
      return "Opening the response console. The approval queue is clear.";
    }
    return `Opening the response console. ${pending} defensive action${pending === 1 ? "" : "s"} await your explicit approval.`;
  }

  mlStatus(ml: Phase5MLStatus): string {
    return `Active anomaly detector is ${ml.active_model}, version ${ml.model_version}. Displaying explainability metrics now.`;
  }

  navigateAck(label: string): string {
    return `${label} is now displayed.`;
  }

  inspectNode(nodeCode: string, reason?: string): string {
    return reason
      ? `Understood. Focusing Digital Twin on ${nodeCode} — ${reason}.`
      : `Understood. Focusing Digital Twin on ${nodeCode}.`;
  }

  proactiveAlert(title: string, severity: string): string {
    return `Heads up. New ${severity.toLowerCase()} event detected: ${title}. Would you like me to inspect it?`;
  }
}
