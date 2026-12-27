import type { Settings } from "../config.js";
import type { SqliteDb } from "../db/sqlite.js";
import { computeReachability } from "../twin/reachability.js";
import { clamp, parseJsonSafe, roundTo, uid, utcNowIso } from "../utils/security.js";

export const SIMULATION_NOTICE =
  "Synthetic simulation only. No real network device was contacted or modified. " +
  "Anomalies indicate deviation from a synthetic baseline and do not confirm a real-world breach.";

export interface AttackChainStage {
  step: number;
  stage: string;
  timestamp: string;
  source_ref: string;
  detail: string;
  confidence: number;
  status: "observed" | "inferred_exposure" | "contained" | "unexecuted";
}

export interface ActionConsequenceGuide {
  action_type: string;
  label: string;
  already_executed: boolean;
  execution_count: number;
  consequence_summary: string;
  service_impact: string;
  blast_radius_effect: string;
  reversible: boolean;
}

export function computeRiskAssessment(
  db: SqliteDb,
  params: {
    incidentId: number;
    nodeId: number;
    anomalyScore: number;
    severity: string;
    threatCategory: string;
    featureContributions?: Array<Record<string, unknown>>;
  },
) {
  const node = db
    .prepare("SELECT id, code, criticality, exposure, status FROM network_nodes WHERE id = ?")
    .get(params.nodeId) as { id: number; code: string; criticality: number; exposure: number; status: string } | undefined;

  const crit = node?.criticality ?? 3;
  const exp = node?.exposure ?? 0.4;
  const sevBonus =
    params.severity === "CRITICAL" ? 22 : params.severity === "HIGH" ? 14 : params.severity === "MEDIUM" ? 7 : 2;
  const riskScore = roundTo(clamp(params.anomalyScore * 52 + crit * 5.2 + exp * 16 + sevBonus, 10, 99), 2);
  const riskCategory =
    riskScore >= 85 ? "Critical Risk" : riskScore >= 65 ? "High Risk" : riskScore >= 40 ? "Elevated Risk" : "Low Watch";

  const evidence = [
    {
      source: "ml_detector",
      label: "ML Anomaly Score",
      fact: `${params.threatCategory} anomaly score ${params.anomalyScore.toFixed(3)}`,
      contribution: roundTo(params.anomalyScore * 52, 2),
    },
    {
      source: "asset_criticality",
      label: "Asset Criticality & Exposure",
      fact: `Node ${node?.code ?? params.nodeId} criticality ${crit}/5 · exposure ${exp}`,
      contribution: roundTo(crit * 5.2 + exp * 16, 2),
    },
    ...(params.featureContributions ?? []).slice(0, 3).map((f) => ({
      source: "telemetry_feature",
      label: String(f.label ?? f.feature ?? "feature"),
      fact: `Value ${f.value ?? "?"} (z=${f.z_score ?? f.marginal_z ?? "?"}, dir=${f.direction ?? "high"})`,
      contribution: Number(f.contribution ?? 5),
    })),
  ];

  const explanation = `Composite synthetic risk ${riskScore}/100 (${riskCategory}) combining ML deviation, asset criticality (${crit}/5), and exposure (${exp}).`;
  return {
    risk_score: riskScore,
    risk_category: riskCategory,
    explanation,
    evidence,
    assessed_at: utcNowIso(),
  };
}

export function deriveMitreTechniques(opts: {
  title: string;
  threatCategory: string;
  scenarioTag?: string | null;
}) {
  const blob = `${opts.title} ${opts.threatCategory} ${opts.scenarioTag ?? ""}`.toLowerCase();
  const list: Array<{ technique_id: string; name: string; tactic: string; evidence_basis: string }> = [];

  if (/(auth|credential|brute)/.test(blob)) {
    list.push({
      technique_id: "T1110",
      name: "Brute Force",
      tactic: "Credential Access",
      evidence_basis: "Elevated authentication failures and failed connections on target asset.",
    });
  }
  if (/(lateral|policy|remote|recon)/.test(blob)) {
    list.push({
      technique_id: "T1021",
      name: "Remote Services",
      tactic: "Lateral Movement",
      evidence_basis: "Cross-zone segmentation policy violation or lateral connection burst.",
    });
  }
  if (/(exfil|data transfer|bytes)/.test(blob)) {
    list.push({
      technique_id: "T1041",
      name: "Exfiltration Over C2 Channel",
      tactic: "Exfiltration",
      evidence_basis: "Abnormal outbound traffic volume and elevated egress ratio.",
    });
  }
  if (/(flood|connection patterns)/.test(blob)) {
    list.push({
      technique_id: "T1498",
      name: "Network Denial of Service",
      tactic: "Impact",
      evidence_basis: "High-frequency connection surge saturating telemetry baselines.",
    });
  }
  if (/(resource|hijack|cpu|memory)/.test(blob)) {
    list.push({
      technique_id: "T1496",
      name: "Resource Hijacking",
      tactic: "Impact",
      evidence_basis: "Sustained anomalous CPU and memory saturation.",
    });
  }
  if (list.length === 0) {
    list.push({
      technique_id: "T1071",
      name: "Application Layer Protocol",
      tactic: "Command and Control",
      evidence_basis: "Baseline telemetry divergence across synthetic protocol features.",
    });
  }
  return list;
}

export function buildBlastRadius(db: SqliteDb, nodeCode: string) {
  const dbNodes = db
    .prepare("SELECT code, name FROM network_nodes WHERE node_type = 'database' ORDER BY criticality DESC, id ASC LIMIT 4")
    .all() as Array<{ code: string; name: string }>;

  const reachableCriticalDatabases: Array<{
    target_code: string;
    target_name: string;
    min_hops: number;
    sample_path: string[];
  }> = [];

  for (const dbn of dbNodes) {
    if (dbn.code === nodeCode) continue;
    try {
      const reach = computeReachability(db, {
        source: nodeCode,
        destination: dbn.code,
        mode: "effective",
        maxHops: 4,
        maxPaths: 1,
      });
      if (reach.reachable && reach.paths.length > 0) {
        reachableCriticalDatabases.push({
          target_code: dbn.code,
          target_name: dbn.name,
          min_hops: reach.paths[0].hop_count,
          sample_path: reach.paths[0].node_codes,
        });
      }
    } catch {
      // Ignore unreachable nodes cleanly
    }
  }

  const nodeRow = db.prepare("SELECT id FROM network_nodes WHERE code = ?").get(nodeCode) as { id: number } | undefined;
  const polViolations = nodeRow
    ? (
        db
          .prepare(
            "SELECT COUNT(*) as c FROM network_connections WHERE (source_id = ? OR target_id = ?) AND policy_status = 'prohibited'",
          )
          .get(nodeRow.id, nodeRow.id) as { c: number }
      ).c
    : 0;

  return {
    policy_violations_on_node: polViolations,
    reachable_critical_databases: reachableCriticalDatabases,
  };
}

export function seedRecommendationsForIncident(
  db: SqliteDb,
  incidentId: number,
  threatCategory: string,
  nodeCode: string,
): void {
  const existing = (db.prepare("SELECT COUNT(*) as c FROM ai_recommendations WHERE incident_id = ?").get(incidentId) as { c: number }).c;
  if (existing > 0) return;

  const now = utcNowIso();
  const stmt = db.prepare(
    `INSERT INTO ai_recommendations (incident_id, title, action_type, rationale, expected_impact, priority, confidence, approval_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  );
  stmt.run(
    incidentId,
    `Isolate ${nodeCode} from lateral zones`,
    "isolate_node",
    `Contains ${threatCategory} propagation in the simulated topology without impacting upstream core gateways.`,
    "Severs outbound active edges and halts multi-hop reachability toward Data Vault systems.",
    1,
    0.92,
    now,
  );
  stmt.run(
    incidentId,
    `Quarantine or Elevate Monitoring on ${nodeCode}`,
    "increase_monitoring",
    "Doubles event telemetry capture visibility during investigation while maintaining rollback reversibility.",
    "Preserves service availability while collecting additional corroborating flow observables.",
    2,
    0.86,
    now,
  );
}

export function investigateLegacyIncident(
  db: SqliteDb,
  legacyIncidentId: number,
  opts?: { persistP5Assessment?: boolean },
) {
  const inc = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(legacyIncidentId) as
    | Record<string, unknown>
    | undefined;
  if (!inc) throw new Error("Incident not found");

  const node = db.prepare("SELECT * FROM network_nodes WHERE id = ?").get(inc.node_id as number) as
    | Record<string, unknown>
    | undefined;
  const det = inc.detection_id
    ? (db.prepare("SELECT * FROM threat_detections WHERE id = ?").get(inc.detection_id as number) as Record<string, unknown> | undefined)
    : undefined;
  const tel = det?.telemetry_event_id
    ? (db.prepare("SELECT * FROM telemetry_events WHERE id = ?").get(det.telemetry_event_id as number) as Record<string, unknown> | undefined)
    : undefined;

  const nodeId = Number(inc.node_id);
  const nodeCode = String(node?.code ?? "NS-UNKNOWN");
  const nodeStatus = String(node?.status ?? "healthy");
  const threatCategory = String(det?.threat_category ?? "Anomalous network behavior");
  const anomalyScore = Number(det?.anomaly_score ?? 0.65);
  const featJson = parseJsonSafe<{ top_features?: Array<Record<string, unknown>> }>(
    det?.feature_contributions_json as string,
    {},
  );

  const risk = computeRiskAssessment(db, {
    incidentId: legacyIncidentId,
    nodeId,
    anomalyScore,
    severity: String(inc.severity),
    threatCategory,
    featureContributions: featJson.top_features,
  });

  const existingAsm = db.prepare("SELECT id FROM risk_assessments WHERE incident_id = ?").get(legacyIncidentId) as
    | { id: number }
    | undefined;
  if (!existingAsm) {
    db.prepare(
      `INSERT INTO risk_assessments (incident_id, node_id, risk_score, risk_category, explanation, evidence_json, assessed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(legacyIncidentId, nodeId, risk.risk_score, risk.risk_category, risk.explanation, JSON.stringify(risk.evidence), risk.assessed_at);
  }
  seedRecommendationsForIncident(db, legacyIncidentId, threatCategory, nodeCode);

  // Correlate related alerts & telemetry on this asset + directly connected peers
  const relatedDetections = db
    .prepare(
      `SELECT d.detection_uid, d.detected_at, d.threat_category, d.severity, d.anomaly_score, d.explanation, n.code AS node_code
       FROM threat_detections d
       JOIN network_nodes n ON d.node_id = n.id
       WHERE d.node_id = ? OR d.node_id IN (
         SELECT target_id FROM network_connections WHERE source_id = ?
         UNION SELECT source_id FROM network_connections WHERE target_id = ?
       )
       ORDER BY d.detected_at DESC LIMIT 8`,
    )
    .all(nodeId, nodeId, nodeId) as Array<Record<string, unknown>>;

  const recentNodeEvents = db
    .prepare(
      `SELECT event_uid, timestamp, protocol, destination_port, scenario_tag, policy_status, source_ip, destination_ip, observable_domain,
              traffic_bytes, auth_failures, failed_connections, cpu_utilization, bytes_out_ratio, packet_loss_pct
       FROM telemetry_events WHERE source_node_id = ? ORDER BY timestamp DESC LIMIT 6`,
    )
    .all(nodeId) as Array<Record<string, unknown>>;

  const corrs = det
    ? (db
        .prepare(
          `SELECT correlation_uid, match_type, matched_field, matched_value, correlation_score, explanation, created_at
           FROM threat_correlations WHERE detection_id = ? OR telemetry_event_id = ? OR node_id = ?
           ORDER BY created_at DESC LIMIT 6`,
        )
        .all(det.id as number, det.telemetry_event_id as number, nodeId) as Array<Record<string, unknown>>)
    : [];

  const responses = db
    .prepare("SELECT action_type, status, actor, approval_note, executed_at, requested_at FROM response_actions WHERE incident_id = ? ORDER BY requested_at ASC")
    .all(legacyIncidentId) as Array<Record<string, unknown>>;

  const blastRadius = buildBlastRadius(db, nodeCode);
  const mitre = deriveMitreTechniques({
    title: String(inc.title),
    threatCategory,
    scenarioTag: tel ? String(tel.scenario_tag) : null,
  });

  // Identify factual suspicious patterns observed in real records
  const suspiciousPatterns: string[] = [];
  if (tel) {
    if (Number(tel.auth_failures) >= 8) {
      suspiciousPatterns.push(`Authentication failure burst: ${Number(tel.auth_failures).toFixed(0)} failures recorded on ${tel.event_uid}.`);
    }
    if (Number(tel.bytes_out_ratio) >= 0.7) {
      suspiciousPatterns.push(`Asymmetric outbound transfer ratio (${(Number(tel.bytes_out_ratio) * 100).toFixed(1)}% egress, ${Math.round(Number(tel.traffic_bytes)).toLocaleString()} bytes).`);
    }
    if (Number(tel.cpu_utilization) >= 80) {
      suspiciousPatterns.push(`Compute resource saturation: CPU at ${Number(tel.cpu_utilization).toFixed(1)}%.`);
    }
    if (tel.policy_status === "prohibited") {
      suspiciousPatterns.push(`Cross-zone segmentation policy violation observed on flow ${tel.source_ip ?? nodeCode} -> ${tel.destination_ip ?? "target"}.`);
    }
  }
  if (relatedDetections.length > 1) {
    suspiciousPatterns.push(`${relatedDetections.length} correlated detections across ${nodeCode} and adjacent connected peers.`);
  }
  if (corrs.some((c) => c.match_type === "direct_ioc_match")) {
    const match = corrs.find((c) => c.match_type === "direct_ioc_match")!;
    suspiciousPatterns.push(`Direct IOC indicator match (${match.matched_field}=${match.matched_value}, score=${match.correlation_score}).`);
  }

  // Reconstruct Attack Chain strictly from actual records
  const attackChain: AttackChainStage[] = [];
  let stepNum = 1;
  if (tel) {
    attackChain.push({
      step: stepNum++,
      stage: "Initial Anomalous Telemetry",
      timestamp: String(tel.timestamp),
      source_ref: String(tel.event_uid),
      detail: `${tel.protocol}${tel.destination_port ? `:${tel.destination_port}` : ""} telemetry on ${nodeCode} (${tel.scenario_tag}) triggered baseline deviation.`,
      confidence: Number(det?.confidence ?? 0.8),
      status: "observed",
    });
  }
  if (det) {
    const topDrivers = (featJson.top_features ?? [])
      .slice(0, 2)
      .map((f) => `${f.label ?? f.feature} (z=${f.z_score ?? "?"})`)
      .join(", ");
    attackChain.push({
      step: stepNum++,
      stage: "ML Statistical Detection",
      timestamp: String(det.detected_at),
      source_ref: String(det.detection_uid),
      detail: `${det.threat_category} flagged by ${det.model_name} (score=${Number(det.anomaly_score).toFixed(3)} >= ${det.threshold}; drivers: ${topDrivers || "composite vector"}).`,
      confidence: Number(det.calibrated_probability ?? det.confidence ?? 0.85),
      status: "observed",
    });
  }
  if (corrs.length > 0) {
    const topCorr = corrs[0];
    attackChain.push({
      step: stepNum++,
      stage: "Threat Intelligence Correlation",
      timestamp: String(topCorr.created_at),
      source_ref: String(topCorr.correlation_uid),
      detail: String(topCorr.explanation),
      confidence: Number(topCorr.correlation_score),
      status: "observed",
    });
  }
  if (blastRadius.reachable_critical_databases.length > 0) {
    const p = blastRadius.reachable_critical_databases[0];
    attackChain.push({
      step: stepNum++,
      stage: "Potential Lateral Blast Radius (Unblocked)",
      timestamp: utcNowIso(),
      source_ref: p.target_code,
      detail: `${p.sample_path.join(" -> ")} (${p.min_hops} hops) reaches critical Data Vault ${p.target_code} unless segmented/contained.`,
      confidence: 0.78,
      status: "inferred_exposure",
    });
  } else {
    attackChain.push({
      step: stepNum++,
      stage: "Lateral Path Status",
      timestamp: utcNowIso(),
      source_ref: nodeCode,
      detail: nodeStatus === "isolated" || nodeStatus === "quarantined"
        ? `Asset ${nodeCode} is ${nodeStatus}; active lateral propagation paths are severed.`
        : `No active unblocked paths from ${nodeCode} currently reach critical database assets.`,
      confidence: 0.9,
      status: nodeStatus === "isolated" || nodeStatus === "quarantined" ? "contained" : "observed",
    });
  }

  const executedActions = responses.filter((r) => r.status === "executed");
  const actionConsequences: ActionConsequenceGuide[] = [
    {
      action_type: "isolate_node",
      label: `Isolate ${nodeCode}`,
      already_executed: executedActions.some((a) => a.action_type === "isolate_node"),
      execution_count: executedActions.filter((a) => a.action_type === "isolate_node").length,
      consequence_summary: `Places simulated node ${nodeCode} into 'isolated' status, marks connected links inactive & blocked, and updates linked Phase 1/5 incidents to 'contained'.`,
      service_impact: "Blocks inbound/outbound service RPC traffic on this node in the simulation until analyst recovery.",
      blast_radius_effect: `Eliminates all ${blastRadius.reachable_critical_databases.length} currently reachable Data Vault paths from ${nodeCode}.`,
      reversible: true,
    },
    {
      action_type: "quarantine_asset",
      label: `Quarantine ${nodeCode}`,
      already_executed: nodeStatus === "quarantined",
      execution_count: executedActions.filter((a) => a.action_type === "quarantine_asset").length,
      consequence_summary: `Places ${nodeCode} under strict quarantine cage in the 3D Digital Twin and severs active simulation spread.`,
      service_impact: "Holds workload in forensic quarantine state while retaining telemetry inspection records.",
      blast_radius_effect: "Reduces active lateral spread risk score and locks cross-zone edges.",
      reversible: true,
    },
    {
      action_type: "increase_monitoring",
      label: `Elevate Monitoring on ${nodeCode}`,
      already_executed: String(node?.monitoring_level) === "elevated",
      execution_count: executedActions.filter((a) => a.action_type === "increase_monitoring").length,
      consequence_summary: "Sets node monitoring_level to 'elevated' so simulation ticks prioritize deep telemetry capture on this asset.",
      service_impact: "Zero traffic disruption; service continuity remains 100% online.",
      blast_radius_effect: "Does not block lateral movement; improves forensic certainty before disruptive containment.",
      reversible: true,
    },
    {
      action_type: "recover_node",
      label: `Recover ${nodeCode}`,
      already_executed: String(inc.status) === "recovered",
      execution_count: executedActions.filter((a) => a.action_type === "recover_node").length,
      consequence_summary: `Restores ${nodeCode} to healthy status, re-enables benign connections, and closes incident lifecycle as recovered.`,
      service_impact: "Restores full service routing; should only run once threat drivers stabilize.",
      blast_radius_effect: "Re-opens zone-permitted reachability paths from this node.",
      reversible: true,
    },
  ];

  const missingEvidence: string[] = [];
  if (corrs.length === 0) {
    missingEvidence.push("No external or feed IOC indicator match is currently linked to this incident.");
  }
  if (!tel?.observable_domain && !tel?.destination_ip) {
    missingEvidence.push("Destination IP / domain observable metadata is absent in the triggering telemetry flow.");
  }
  if (executedActions.length === 0) {
    missingEvidence.push("No containment or remediation action has been executed on this incident yet.");
  }

  const reachSummary =
    blastRadius.reachable_critical_databases.length > 0
      ? `${blastRadius.reachable_critical_databases.length} critical DB tier asset(s) reachable (${blastRadius.reachable_critical_databases.map((d) => `${d.target_code} in ${d.min_hops} hops`).join(", ")}).`
      : nodeStatus === "isolated" || nodeStatus === "quarantined"
        ? `Asset is ${nodeStatus}; all active paths to critical databases are severed.`
        : "No active paths currently reach critical database assets.";

  const summary =
    `Asset ${nodeCode} (${node?.node_type ?? "node"}, status=${nodeStatus}, zone=${node?.zone ?? "core"}) triggered ${threatCategory} ` +
    `(ML score ${anomalyScore.toFixed(3)}, severity=${inc.severity}, composite risk ${risk.risk_score}/100). ` +
    `Blast radius: ${reachSummary}`;

  const priority = risk.risk_score >= 85 ? "P1" : risk.risk_score >= 65 ? "P2" : risk.risk_score >= 40 ? "P3" : "P4";
  const confidence = Number(det?.calibrated_probability ?? det?.confidence ?? 0.85);
  const recommendationsP5 = [
    { action_type: "isolate_node", target_ref: nodeCode, rationale: "Isolate asset if unauthorized lateral paths exist." },
    { action_type: "increase_monitoring", target_ref: nodeCode, rationale: "Capture elevated telemetry before containment rollback." },
  ];

  // Unified timeline from incident + detections + executed responses
  const incTimeline = parseJsonSafe<Array<Record<string, unknown>>>(inc.timeline_json as string, []);
  const timeline = [
    ...incTimeline.map((t) => ({
      timestamp: String(t.timestamp ?? inc.created_at),
      event: String(t.event ?? "event"),
      actor: String(t.actor ?? "system"),
      detail: String(t.detail ?? ""),
    })),
    ...corrs.map((c) => ({
      timestamp: String(c.created_at),
      event: "ioc_correlation",
      actor: "threat_intel",
      detail: String(c.explanation),
    })),
  ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  if (opts?.persistP5Assessment && inc.p5_incident_uid) {
    const p5 = db
      .prepare("SELECT id FROM phase5_incidents WHERE incident_uid = ?")
      .get(String(inc.p5_incident_uid)) as { id: number } | undefined;
    if (p5) {
      const asmCount = (db.prepare("SELECT COUNT(*) as c FROM phase5_assessments WHERE incident_id = ?").get(p5.id) as { c: number }).c;
      if (asmCount === 0) {
        db.prepare(
          `INSERT INTO phase5_assessments
           (assessment_uid, incident_id, risk_score, confidence, priority, summary, rationale,
            missing_evidence_json, recommendations_json, alternative_recommendations_json, mitre_techniques_json, is_deterministic, llm_used, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 1, 0, ?)`,
        ).run(
          uid("P5-ASM"),
          p5.id,
          risk.risk_score,
          confidence,
          priority,
          summary,
          risk.explanation,
          JSON.stringify(missingEvidence),
          JSON.stringify(recommendationsP5),
          JSON.stringify(mitre),
          utcNowIso(),
        );
      }
    }
  }

  return {
    assessment: {
      id: existingAsm?.id ?? 1,
      incident_id: legacyIncidentId,
      node_id: nodeId,
      ...risk,
    },
    summary,
    explanation_source: "deterministic" as const,
    risk_score: risk.risk_score,
    priority,
    confidence,
    severity: String(inc.severity),
    evidence: risk.evidence,
    missing_evidence: missingEvidence,
    suspicious_patterns: suspiciousPatterns,
    mitre_techniques: mitre,
    blast_radius: blastRadius,
    attack_chain: attackChain,
    action_consequences: actionConsequences,
    related_detections: relatedDetections,
    recent_telemetry: recentNodeEvents,
    correlations: corrs,
    investigation_timeline: timeline,
    recommendations_p5: recommendationsP5,
    recovery_recommendations: [
      `Confirm telemetry stability across recent flows on ${nodeCode} prior to recovery.`,
      `Review ${blastRadius.policy_violations_on_node} segmentation violation(s) associated with ${nodeCode}.`,
    ],
    potential_business_impact:
      blastRadius.reachable_critical_databases.length > 0
        ? `High simulated business impact: lateral exposure reaches ${blastRadius.reachable_critical_databases.map((d) => `${d.target_code} (${d.min_hops} hops)`).join(", ")}.`
        : "Contained zone exposure; no unblocked path currently reaches Data Vault storage assets.",
    simulation_notice: SIMULATION_NOTICE,
  };
}

export async function answerInvestigationQuery(
  db: SqliteDb,
  legacyIncidentId: number,
  question: string,
  settings?: Settings,
) {
  const inv = investigateLegacyIncident(db, legacyIncidentId);
  const inc = db.prepare("SELECT * FROM security_incidents WHERE id = ?").get(legacyIncidentId) as Record<string, unknown>;
  const node = db.prepare("SELECT code, node_type, status, zone, criticality FROM network_nodes WHERE id = ?").get(inc.node_id as number) as Record<string, unknown>;

  const q = question.toLowerCase();
  let answer = "";
  let explanationSource: "deterministic" | "llm" = "deterministic";

  // Optional live LLM enhancement strictly bounded by verified simulation facts
  if (settings?.llmEnabled && settings.openaiApiKey) {
    try {
      const factBundle = {
        incident_uid: inc.incident_uid,
        status: inc.status,
        severity: inc.severity,
        risk_score: inv.risk_score,
        confidence: inv.confidence,
        asset: node,
        suspicious_patterns: inv.suspicious_patterns,
        evidence: inv.evidence,
        missing_evidence: inv.missing_evidence,
        mitre_techniques: inv.mitre_techniques,
        blast_radius: inv.blast_radius,
        attack_chain: inv.attack_chain,
        action_consequences: inv.action_consequences.map((a) => ({
          action_type: a.action_type,
          already_executed: a.already_executed,
          consequence_summary: a.consequence_summary,
        })),
      };
      const resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${settings.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: settings.openaiModel || "gpt-4o-mini",
          temperature: 0.1,
          max_tokens: 350,
          messages: [
            {
              role: "system",
              content:
                "You are NEXUS AI INTELLIGENCE, an enterprise cybersecurity investigation assistant. " +
                "Base every statement strictly on the provided simulation JSON evidence. Never invent indicators, hosts, or actions not shown in factBundle. State explicitly if an action has NOT been executed yet.",
            },
            {
              role: "user",
              content: `Question: ${question}\n\nVerified Simulation Evidence:\n${JSON.stringify(factBundle)}`,
            },
          ],
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) {
          answer = text;
          explanationSource = "llm";
        }
      }
    } catch {
      // Deterministic rules-based fallback below always guarantees grounded response
    }
  }

  if (!answer) {
    if (/(why|flag|suspicious|trigger|detect)/.test(q)) {
      const patterns = inv.suspicious_patterns.length > 0 ? inv.suspicious_patterns.join(" ") : inv.summary;
      const topEv = inv.evidence.map((e) => e.fact).join("; ");
      answer = `Asset ${node.code} (${node.node_type}, status=${node.status}) was flagged (${inv.severity}, confidence=${inv.confidence.toFixed(2)}): ${patterns} Recorded signals: ${topEv}.`;
    } else if (/(chain|sequence|timeline|reconstruct|stage)/.test(q)) {
      const chainText = inv.attack_chain
        .map((c) => `[${c.step}] ${c.stage} (${c.source_ref}, ${c.status}): ${c.detail}`)
        .join(" ");
      answer = `Reconstructed attack chain from stored telemetry & topology: ${chainText}`;
    } else if (/(business|impact|consequence|critical|damage)/.test(q)) {
      answer = `Business Impact Assessment: ${inv.potential_business_impact} Current asset status is '${node.status}' with composite risk ${inv.risk_score}/100. Missing evidence gaps: ${inv.missing_evidence.join(" ") || "none"}.`;
    } else if (/(which|asset|at risk|blast|radius|reach|peer|database|lateral)/.test(q)) {
      const paths = inv.blast_radius.reachable_critical_databases
        .map((p) => `${p.target_code} (${p.target_name}) in ${p.min_hops} hops via ${p.sample_path.join(" -> ")}`)
        .join("; ");
      const peers = Array.from(new Set(inv.related_detections.map((d) => String(d.node_code)))).join(", ");
      answer = `Assets at risk from ${node.code}: ${paths || "no active unblocked Data Vault paths reachable"}. Related detections observed on: ${peers || node.code}. Policy violations on node: ${inv.blast_radius.policy_violations_on_node}.`;
    } else if (/(next|do|recommend|contain|isolate|action|approve|should)/.test(q)) {
      const alreadyContained = node.status === "isolated" || node.status === "quarantined";
      const recText = alreadyContained
        ? `Asset ${node.code} is already '${node.status}'. Monitor telemetry stabilization before executing simulated recovery.`
        : `No containment has been executed yet. Recommended next step: approve 'isolate_node' on ${node.code} — consequence: ${inv.action_consequences[0]?.consequence_summary ?? "severs lateral edges"}. Alternatively run 'increase_monitoring' with zero traffic disruption.`;
      answer = `${recText} Evidence gaps: ${inv.missing_evidence.join(" ") || "none"}.`;
    } else if (/(mitre|tactic|technique)/.test(q)) {
      answer = `MITRE ATT&CK mapping: ${inv.mitre_techniques.map((t) => `${t.technique_id} ${t.name} [${t.tactic}] — ${t.evidence_basis}`).join(" | ")}.`;
    } else {
      answer = `${inv.summary} Patterns: ${inv.suspicious_patterns.join(" ") || "single baseline anomaly."} Next recommendation: ${inc.status === "contained" ? "verify stabilization & recover" : `review evidence and consider isolating ${node.code}`}.`;
    }
  }

  return {
    incident_id: legacyIncidentId,
    question,
    answer,
    explanation_source: explanationSource,
    confidence: inv.confidence,
    severity: inv.severity,
    mitre_techniques: inv.mitre_techniques,
    blast_radius: inv.blast_radius,
    attack_chain: inv.attack_chain,
    action_consequences: inv.action_consequences,
    missing_evidence: inv.missing_evidence,
    simulation_notice: SIMULATION_NOTICE,
  };
}
