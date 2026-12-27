import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import { getPhase5MLAdapter } from "../ml/conditionedMahalanobis.js";
import { classifyDetection, getDetector, type ClassificationResult, type DetectionResult } from "../ml/isolationDetector.js";
import type { DomainEventRecord, Severity, TelemetryFeatures } from "../types.js";
import { clamp, parseJsonSafe, roundTo, uid, utcNowIso } from "../utils/security.js";
import { auditLog } from "./audit.js";
import { ensureDefaultDetectionRules, evaluateDetectionRules, type MatchedRuleResult } from "./detectionRules.js";
import { ensureLinkedPhase5Incident, updateAssetThreatPosture } from "./incidentsSync.js";
import { investigateLegacyIncident } from "./investigation.js";
import { correlateObservables } from "./threatIntel.js";

export interface TelemetryPipelineParams {
  eventId: number;
  eventUid: string;
  timestamp: string;
  sourceNodeId: number;
  sourceCode: string;
  destinationNodeId?: number | null;
  destinationCode?: string | null;
  sourceIp?: string | null;
  destinationIp?: string | null;
  destinationPort?: number | null;
  protocol?: string | null;
  observableDomain?: string | null;
  observableUrl?: string | null;
  fileHash?: string | null;
  policyStatus?: string | null;
  scenarioTag: string;
  campaignUid?: string | null;
  sessionId?: number | null;
  features?: TelemetryFeatures;
  detectorResult?: DetectionResult;
  classification?: ClassificationResult;
  mlMeta?: ReturnType<typeof evaluateEventWithUnifiedML>["mlMeta"];
  originatingEventUid?: string | null;
  eventBus?: SharedEventBus;
  emitEvents?: boolean;
}

export interface PipelineProcessOutcome {
  detection: {
    id: number;
    detection_uid: string;
    severity: Severity;
    rule_uid: string;
    risk_score: number;
    suppressed_count: number;
  } | null;
  incident: { id: number; incident_uid: string; p5_incident_uid: string } | null;
  anomaly: boolean;
  suppressed: boolean;
  suppressed_by_alert_uid: string | null;
}

const SEVERITY_RANK: Record<Severity, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

const busAttachedDbs = new WeakSet<SharedEventBus>();
const pendingTelemetryInputs = new Map<string, TelemetryPipelineParams>();
const processedBusOutcomes = new Map<string, PipelineProcessOutcome>();

function recordBusOutcome(eventUid: string, outcome: PipelineProcessOutcome): void {
  processedBusOutcomes.set(eventUid, outcome);
  if (processedBusOutcomes.size > 250) {
    const firstKey = processedBusOutcomes.keys().next().value;
    if (firstKey) processedBusOutcomes.delete(firstKey);
  }
}

export function consumeBusDetectionOutcome(eventUid: string): PipelineProcessOutcome | undefined {
  const out = processedBusOutcomes.get(eventUid);
  if (out) processedBusOutcomes.delete(eventUid);
  return out;
}

export function evaluateEventWithUnifiedML(
  features: TelemetryFeatures,
  params: { nodeType: string; nodeCriticality: number; scenarioTag?: string },
): {
  detectorResult: DetectionResult;
  classification: ClassificationResult;
  mlMeta: {
    calibrated_probability: number | null;
    risk_band: string;
    conditioning_scope: string;
    conditioning_fallback_used: boolean;
    is_ml_fallback: boolean;
    explanation_details: Record<string, unknown>;
  };
} {
  const iso = getDetector().evaluate(features);
  const p4 = getPhase5MLAdapter().evaluateObservable(features, { nodeType: params.nodeType });

  const unifiedIsAnomaly = Boolean(p4.is_anomaly || iso.is_anomaly);
  const score = p4.is_anomaly ? p4.anomaly_score : Math.max(p4.anomaly_score, iso.anomaly_score);
  const mergedResult: DetectionResult = {
    anomaly_score: score,
    is_anomaly: unifiedIsAnomaly,
    confidence: p4.is_anomaly ? p4.confidence : iso.confidence,
    threshold: p4.is_anomaly ? p4.threshold : iso.threshold,
    model_name: p4.model_name,
    model_version: p4.model_version,
    anomaly_score_definition: iso.anomaly_score_definition,
    confidence_definition: iso.confidence_definition,
    feature_contributions: {
      ...iso.feature_contributions,
      signed_contributions: p4.explanation.signed_contributions,
      conditional_residuals: p4.explanation.conditional_residuals,
      direct_anomaly_drivers: p4.explanation.direct_anomaly_drivers,
      correlated_comovers: p4.explanation.correlated_comovers,
      baseline_profile: p4.explanation.baseline_profile,
      explanation_method: p4.explanation.explanation_method,
    },
  };

  const classification = classifyDetection(mergedResult, params.nodeCriticality, params.scenarioTag, features);

  return {
    detectorResult: mergedResult,
    classification,
    mlMeta: {
      calibrated_probability: p4.calibrated_probability,
      risk_band: p4.risk_band,
      conditioning_scope: p4.selected_profile_scope,
      conditioning_fallback_used: p4.conditioning_fallback_used,
      is_ml_fallback: false,
      explanation_details: p4.explanation as unknown as Record<string, unknown>,
    },
  };
}

function hydrateFeaturesFromRow(db: SqliteDb, eventId: number): {
  features: TelemetryFeatures;
  nodeType: string;
  nodeCriticality: number;
  destCriticality: number;
  destinationCode: string | null;
  protocol: string | null;
  destinationPort: number | null;
} {
  const row = db
    .prepare(
      `SELECT t.*, s.node_type, s.criticality, d.criticality AS dest_crit, d.code AS dest_code
       FROM telemetry_events t
       JOIN network_nodes s ON t.source_node_id = s.id
       LEFT JOIN network_nodes d ON t.destination_node_id = d.id
       WHERE t.id = ?`,
    )
    .get(eventId) as Record<string, unknown> | undefined;
  if (!row) {
    return {
      features: {
        traffic_bytes: 0,
        connection_frequency: 0,
        failed_connections: 0,
        auth_failures: 0,
        cpu_utilization: 0,
        memory_utilization: 0,
        packet_loss_pct: 0,
        bytes_out_ratio: 0,
      },
      nodeType: "server",
      nodeCriticality: 3,
      destCriticality: 3,
      destinationCode: null,
      protocol: null,
      destinationPort: null,
    };
  }
  return {
    features: {
      traffic_bytes: Number(row.traffic_bytes),
      connection_frequency: Number(row.connection_frequency),
      failed_connections: Number(row.failed_connections),
      auth_failures: Number(row.auth_failures),
      cpu_utilization: Number(row.cpu_utilization),
      memory_utilization: Number(row.memory_utilization),
      packet_loss_pct: Number(row.packet_loss_pct),
      bytes_out_ratio: Number(row.bytes_out_ratio),
    },
    nodeType: String(row.node_type ?? "server"),
    nodeCriticality: Number(row.criticality ?? 3),
    destCriticality: Number(row.dest_crit ?? 1),
    destinationCode: row.dest_code ? String(row.dest_code) : null,
    protocol: row.protocol ? String(row.protocol) : null,
    destinationPort: row.destination_port !== null && row.destination_port !== undefined ? Number(row.destination_port) : null,
  };
}

function highestSeverity(severities: Severity[]): Severity {
  let best: Severity = "LOW";
  for (const s of severities) {
    if (SEVERITY_RANK[s] > SEVERITY_RANK[best]) best = s;
  }
  return best;
}

function computeCompositeRiskAndConfidence(opts: {
  matchedRules: MatchedRuleResult[];
  detectorResult: DetectionResult;
  calibratedProb: number | null;
  iocMatches: Array<Record<string, unknown>>;
  policyStatus: string | null | undefined;
  maxAssetCriticality: number;
  baseSeverity: Severity;
}): {
  riskScore: number;
  riskBreakdown: Record<string, number>;
  severity: Severity;
  confidence: number;
  signalAgreement: string;
  confidenceDefinition: string;
  classificationReason: string;
} {
  const { matchedRules, detectorResult, calibratedProb, iocMatches, policyStatus, maxAssetCriticality, baseSeverity } = opts;

  const topRuleScore = matchedRules.length > 0 ? Math.max(...matchedRules.map((r) => r.rule_score)) : 12;
  const multiRuleBonus = Math.min(8, Math.max(0, matchedRules.length - 1) * 4);
  const ruleComponent = roundTo(Math.min(35, topRuleScore * 0.78 + multiRuleBonus), 1);

  const mlSignal = Math.max(detectorResult.anomaly_score, calibratedProb ?? 0);
  const behavioralComponent = roundTo(mlSignal * 30, 1);

  const correlatedCount = new Set(matchedRules.flatMap((r) => r.correlated_event_uids)).size;
  const iocBoost = iocMatches.length > 0 ? 12 : 0;
  const corrEventBoost = Math.min(8, correlatedCount * 2);
  const policyBoost = policyStatus === "prohibited" ? 6 : 0;
  const correlationComponent = roundTo(Math.min(20, iocBoost + corrEventBoost + policyBoost), 1);

  const criticalityComponent = roundTo((clamp(maxAssetCriticality, 1, 5) / 5) * 15, 1);
  const riskScore = roundTo(
    clamp(ruleComponent + behavioralComponent + correlationComponent + criticalityComponent, 12, 99),
    1,
  );

  let derivedSev: Severity = "LOW";
  if (riskScore >= 82) derivedSev = "CRITICAL";
  else if (riskScore >= 64) derivedSev = "HIGH";
  else if (riskScore >= 42) derivedSev = "MEDIUM";

  const ruleMaxSev = matchedRules.length > 0 ? highestSeverity(matchedRules.map((r) => r.severity)) : "LOW";
  let effectiveSeverity = highestSeverity([baseSeverity, derivedSev, ruleMaxSev]);
  if (iocMatches.some((m) => m.match_type === "direct_ioc_match") && SEVERITY_RANK[effectiveSeverity] < SEVERITY_RANK.HIGH) {
    effectiveSeverity = "HIGH";
  }
  if (policyStatus === "prohibited" && effectiveSeverity === "LOW") {
    effectiveSeverity = "MEDIUM";
  }

  const engineSignals = [
    matchedRules.some((r) => r.rule_type === "threshold" || r.rule_type === "signature") ? "rule_engine" : null,
    detectorResult.is_anomaly ? "behavioral_ml" : null,
    iocMatches.length > 0 || matchedRules.some((r) => r.rule_type === "correlation") ? "correlation_engine" : null,
    policyStatus === "prohibited" ? "policy_engine" : null,
  ].filter(Boolean) as string[];

  const baseConf = Math.max(detectorResult.confidence, calibratedProb ?? 0.55);
  const agreementBonus = Math.max(0, engineSignals.length - 1) * 0.06;
  const confidence = roundTo(clamp(baseConf + agreementBonus, 0.52, 0.99), 4);
  const signalAgreement = `${engineSignals.length} corroborating engine signal(s): ${engineSignals.join(", ") || "rule_fallback"}`;
  const confidenceDefinition =
    "Composite confidence combining ML decision margin, calibrated baseline probability, and orthogonal rule/IOC/correlation agreement.";

  const reasonParts = [
    matchedRules[0] ? `Primary rule ${matchedRules[0].rule_name} (${matchedRules[0].rule_type})` : "Policy/IOC fallback trigger",
    `composite risk ${riskScore}/100`,
    iocMatches.length > 0 ? `${iocMatches.length} Threat Intel IOC match` : null,
    policyStatus === "prohibited" ? "prohibited segmentation traversal" : null,
  ].filter(Boolean);

  return {
    riskScore,
    riskBreakdown: {
      rule_component: ruleComponent,
      behavioral_component: behavioralComponent,
      correlation_component: correlationComponent,
      criticality_component: criticalityComponent,
      composite_risk_score: riskScore,
    },
    severity: effectiveSeverity,
    confidence,
    signalAgreement,
    confidenceDefinition,
    classificationReason: `${reasonParts.join("; ")}.`,
  };
}

function runCoreDetectionPipeline(
  db: SqliteDb,
  params: TelemetryPipelineParams,
  originatingEventUid: string,
): PipelineProcessOutcome {
  ensureDefaultDetectionRules(db);
  const now = utcNowIso();
  const { eventBus, emitEvents = true } = params;

  db.prepare("UPDATE network_nodes SET last_telemetry_at = ? WHERE id = ?").run(params.timestamp, params.sourceNodeId);

  const hydrated = hydrateFeaturesFromRow(db, params.eventId);
  const features = params.features ?? hydrated.features;
  const evalOut =
    params.detectorResult && params.classification && params.mlMeta
      ? { detectorResult: params.detectorResult, classification: params.classification, mlMeta: params.mlMeta }
      : evaluateEventWithUnifiedML(features, {
          nodeType: hydrated.nodeType,
          nodeCriticality: hydrated.nodeCriticality,
          scenarioTag: params.scenarioTag,
        });

  const { detectorResult, classification, mlMeta } = evalOut;
  const hasObservables = Boolean(
    params.sourceIp || params.destinationIp || params.observableDomain || params.observableUrl || params.fileHash,
  );

  const preCorrs = hasObservables
    ? correlateObservables(
        db,
        {
          telemetryEventId: params.eventId,
          nodeId: params.sourceNodeId,
          sourceIp: params.sourceIp,
          destinationIp: params.destinationIp,
          domain: params.observableDomain,
          url: params.observableUrl,
          fileHash: params.fileHash,
          anomalyScore: detectorResult.anomaly_score,
        },
        "threat_pipeline",
      )
    : [];
  const matchedCorrs = preCorrs.filter((c) => c.match_type !== "no_match");
  const matchedIocValues = matchedCorrs.map((c) => String(c.matched_value ?? "")).filter(Boolean);

  const matchedRules = evaluateDetectionRules(db, {
    eventId: params.eventId,
    eventUid: params.eventUid,
    timestamp: params.timestamp,
    sourceNodeId: params.sourceNodeId,
    destinationNodeId: params.destinationNodeId,
    destinationPort: params.destinationPort ?? hydrated.destinationPort,
    policyStatus: params.policyStatus,
    features,
    detectorResult,
    iocMatchCount: matchedCorrs.length,
    matchedIocValues,
  });

  const hasSignal = matchedRules.length > 0 || matchedCorrs.length > 0 || params.policyStatus === "prohibited";
  if (!hasSignal) {
    if (params.sessionId) {
      db.prepare("UPDATE simulation_sessions SET events_processed = events_processed + 1 WHERE id = ?").run(params.sessionId);
    }
    return { detection: null, incident: null, anomaly: false, suppressed: false, suppressed_by_alert_uid: null };
  }

  const primaryRule: MatchedRuleResult = matchedRules[0] ?? {
    rule_uid: matchedCorrs.length > 0 ? "RULE-IOC-CORRELATION" : "RULE-POLICY-GUARD",
    rule_name: matchedCorrs.length > 0 ? "Threat Intel IOC Correlation" : "Segmentation Policy Violation",
    rule_type: matchedCorrs.length > 0 ? "correlation" : "signature",
    category: classification.threat_category,
    severity: params.policyStatus === "prohibited" ? "MEDIUM" : "HIGH",
    priority: 50,
    mitre_technique: "T1071 Application Layer Protocol",
    recommended_investigation:
      "Validate matched observable indicators and inspect policy/connectivity logs for the source and destination assets.",
    suppression_window_seconds: 60,
    window_seconds: 300,
    matched_conditions: [],
    correlated_event_uids: [],
    rule_score: 26,
  };

  const threatCategory =
    matchedRules[0]?.rule_type !== "anomaly" && matchedRules[0]?.category
      ? matchedRules[0].category
      : classification.threat_category;

  const maxCrit = Math.max(hydrated.nodeCriticality, hydrated.destCriticality);
  const scored = computeCompositeRiskAndConfidence({
    matchedRules,
    detectorResult,
    calibratedProb: mlMeta.calibrated_probability,
    iocMatches: matchedCorrs,
    policyStatus: params.policyStatus,
    maxAssetCriticality: maxCrit,
    baseSeverity: classification.severity,
  });

  if (primaryRule.suppression_window_seconds > 0) {
    const existingOpen = db
      .prepare(
        `SELECT id, detection_uid, detected_at, last_seen_at, anomaly_score, risk_score, suppressed_count, risk_breakdown_json, evidence_json
         FROM threat_detections
         WHERE node_id = ?
           AND COALESCE(destination_node_id, 0) = ?
           AND COALESCE(rule_uid, '') = ?
           AND threat_category = ?
           AND alert_status = 'open'
         ORDER BY id DESC LIMIT 1`,
      )
      .get(params.sourceNodeId, params.destinationNodeId ?? 0, primaryRule.rule_uid, threatCategory) as
      | {
          id: number;
          detection_uid: string;
          detected_at: string;
          last_seen_at: string | null;
          anomaly_score: number;
          risk_score: number;
          suppressed_count: number;
          risk_breakdown_json: string;
          evidence_json: string;
        }
      | undefined;

    if (existingOpen) {
      const refIso = existingOpen.last_seen_at || existingOpen.detected_at;
      const deltaMs = Math.abs(Date.parse(params.timestamp) - Date.parse(refIso));
      if (!Number.isNaN(deltaMs) && deltaMs <= primaryRule.suppression_window_seconds * 1000) {
        const nextSupp = Number(existingOpen.suppressed_count ?? 0) + 1;
        const escalated = scored.riskScore >= Number(existingOpen.risk_score ?? 0);
        const nextRisk = escalated ? scored.riskScore : Number(existingOpen.risk_score ?? 0);
        const nextScore = Math.max(Number(existingOpen.anomaly_score ?? 0), detectorResult.anomaly_score);
        const nextBreakdown = escalated
          ? scored.riskBreakdown
          : parseJsonSafe<Record<string, number>>(existingOpen.risk_breakdown_json, scored.riskBreakdown);
        const existingEv = parseJsonSafe<Record<string, unknown>>(existingOpen.evidence_json, {});
        const nextEvidence = {
          ...existingEv,
          risk_breakdown: nextBreakdown,
          last_suppressed_event_uid: params.eventUid,
          last_suppressed_bus_event_uid: originatingEventUid,
        };
        db.prepare(
          `UPDATE threat_detections
           SET suppressed_count = ?, last_seen_at = ?, risk_score = ?, anomaly_score = ?,
               risk_breakdown_json = ?, evidence_json = ?
           WHERE id = ?`,
        ).run(
          nextSupp,
          params.timestamp,
          nextRisk,
          nextScore,
          JSON.stringify(nextBreakdown),
          JSON.stringify(nextEvidence),
          existingOpen.id,
        );

        db.prepare("UPDATE detection_rules SET suppressed_count = suppressed_count + 1 WHERE rule_uid = ?").run(
          primaryRule.rule_uid,
        );
        if (params.sessionId) {
          db.prepare("UPDATE simulation_sessions SET events_processed = events_processed + 1 WHERE id = ?").run(params.sessionId);
        }
        if (emitEvents && eventBus) {
          eventBus.publish(
            {
              event_type: "detection",
              channel: "detection",
              source_module: "detection_analytics_engine",
              entity_type: "threat_detection",
              entity_id: existingOpen.detection_uid,
              severity: scored.severity,
              simulation_session_id: params.sessionId ?? null,
              payload: {
                action: "suppressed",
                suppressed_by_alert_uid: existingOpen.detection_uid,
                suppressed_count: nextSupp,
                rule_uid: primaryRule.rule_uid,
                node_code: params.sourceCode,
                originating_event_uid: originatingEventUid,
              },
            },
            db,
          );
        }
        return {
          detection: null,
          incident: null,
          anomaly: true,
          suppressed: true,
          suppressed_by_alert_uid: existingOpen.detection_uid,
        };
      }
    }
  }

  const whyFlagged: string[] = [];
  for (const mr of matchedRules) {
    for (const c of mr.matched_conditions) {
      whyFlagged.push(`[${mr.rule_name}] ${c.explanation}`);
    }
  }
  const leadFeature = detectorResult.feature_contributions.top_features?.[0];
  if (leadFeature && whyFlagged.length < 4) {
    whyFlagged.push(
      `[Behavioral ML] ${leadFeature.label} at ${leadFeature.value} (|z|=${leadFeature.abs_z_score}) on ${hydrated.nodeType} asset.`,
    );
  }
  for (const corr of matchedCorrs) {
    whyFlagged.push(`[IOC Correlation] Matched ${corr.matched_field}: ${corr.matched_value} (${corr.explanation})`);
  }
  if (params.policyStatus === "prohibited") {
    whyFlagged.push(`[Segmentation Policy] Cross-zone traffic from ${params.sourceCode} marked PROHIBITED.`);
  }

  const destLabel = params.destinationCode ?? hydrated.destinationCode ?? params.destinationIp ?? null;
  const recommendedInvestigation = [
    primaryRule.recommended_investigation,
    destLabel ? `Verify traffic flow integrity between ${params.sourceCode} and destination ${destLabel}.` : null,
    matchedCorrs.length > 0 ? `Check IOC Threat Intel provenance for ${matchedIocValues.join(", ")}.` : null,
  ]
    .filter(Boolean)
    .join(" ");

  const evidencePayload = {
    originating_event_uid: originatingEventUid,
    telemetry_event_uid: params.eventUid,
    scenario_tag: params.scenarioTag,
    why_flagged: whyFlagged,
    rule_conditions: matchedRules.flatMap((m) =>
      m.matched_conditions.map((mc) => ({
        rule_uid: m.rule_uid,
        rule_name: m.rule_name,
        rule_type: m.rule_type,
        mitre_technique: m.mitre_technique,
        ...mc,
      })),
    ),
    correlated_event_uids: Array.from(new Set(matchedRules.flatMap((r) => r.correlated_event_uids))),
    ioc_matches: matchedCorrs.map((c) => ({
      correlation_uid: c.correlation_uid,
      match_type: c.match_type,
      matched_field: c.matched_field,
      matched_value: c.matched_value,
      correlation_score: c.correlation_score,
    })),
    policy_status: params.policyStatus ?? null,
    protocol: params.protocol ?? hydrated.protocol,
    destination_port: params.destinationPort ?? hydrated.destinationPort,
    source_ip: params.sourceIp ?? null,
    destination_ip: params.destinationIp ?? null,
    observable_domain: params.observableDomain ?? null,
    signal_agreement: scored.signalAgreement,
    risk_breakdown: scored.riskBreakdown,
  };

  const conciseExplanation = whyFlagged.slice(0, 3).join(" | ") || classification.explanation;

  const detUid = uid("DET");
  const detInfo = db
    .prepare(
      `INSERT INTO threat_detections
       (detection_uid, telemetry_event_id, node_id, destination_node_id, source_ip, destination_ip, destination_port, protocol,
        detected_at, last_seen_at, model_name, model_version, anomaly_score, threshold, confidence, confidence_definition,
        is_anomaly, threat_category, severity, risk_score, risk_breakdown_json, rule_uid, rule_name, rule_type, matched_rules_json,
        explanation, classification_reason, evidence_json, recommended_investigation, feature_contributions_json,
        calibrated_probability, risk_band, conditioning_scope, conditioning_fallback_used, is_ml_fallback,
        explanation_details_json, alert_status, suppressed_count, originating_event_uid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, ?)`,
    )
    .run(
      detUid,
      params.eventId,
      params.sourceNodeId,
      params.destinationNodeId ?? null,
      params.sourceIp ?? null,
      params.destinationIp ?? null,
      params.destinationPort ?? hydrated.destinationPort ?? null,
      params.protocol ?? hydrated.protocol ?? null,
      params.timestamp,
      params.timestamp,
      detectorResult.model_name,
      detectorResult.model_version,
      detectorResult.anomaly_score,
      detectorResult.threshold,
      scored.confidence,
      scored.confidenceDefinition,
      threatCategory,
      scored.severity,
      scored.riskScore,
      JSON.stringify(scored.riskBreakdown),
      primaryRule.rule_uid,
      primaryRule.rule_name,
      primaryRule.rule_type,
      JSON.stringify(
        matchedRules.map((r) => ({
          rule_uid: r.rule_uid,
          rule_name: r.rule_name,
          rule_type: r.rule_type,
          severity: r.severity,
          mitre_technique: r.mitre_technique,
        })),
      ),
      conciseExplanation,
      scored.classificationReason,
      JSON.stringify(evidencePayload),
      recommendedInvestigation,
      JSON.stringify(detectorResult.feature_contributions),
      mlMeta.calibrated_probability,
      mlMeta.risk_band,
      mlMeta.conditioning_scope,
      mlMeta.conditioning_fallback_used ? 1 : 0,
      mlMeta.is_ml_fallback ? 1 : 0,
      JSON.stringify(mlMeta.explanation_details),
      originatingEventUid,
    );
  const detectionId = Number(detInfo.lastInsertRowid);

  for (const mr of matchedRules) {
    db.prepare("UPDATE detection_rules SET hits_count = hits_count + 1 WHERE rule_uid = ?").run(mr.rule_uid);
  }
  for (const corr of matchedCorrs) {
    db.prepare("UPDATE threat_correlations SET detection_id = ? WHERE id = ?").run(detectionId, corr.id as number);
  }

  const existingInc = db
    .prepare(
      `SELECT id, incident_uid, timeline_json, risk_score FROM security_incidents
       WHERE node_id = ? AND status IN ('open', 'investigating', 'contained')
       ORDER BY id DESC LIMIT 1`,
    )
    .get(params.sourceNodeId) as { id: number; incident_uid: string; timeline_json: string; risk_score: number } | undefined;

  let incidentId: number;
  let incidentUid: string;
  if (existingInc) {
    incidentId = existingInc.id;
    incidentUid = existingInc.incident_uid;
    const tl = JSON.parse(existingInc.timeline_json || "[]") as Array<Record<string, unknown>>;
    tl.push({
      timestamp: now,
      event: "correlated_detection",
      actor: "detection_analytics_engine",
      detail: `${detUid} (${scored.severity}) [${primaryRule.rule_name}] correlated: ${threatCategory}.`,
    });
    db.prepare("UPDATE security_incidents SET timeline_json = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(tl.slice(-20)),
      now,
      incidentId,
    );
  } else {
    incidentUid = uid("INC");
    const initTl = [
      {
        timestamp: now,
        event: "incident_created",
        actor: "detection_analytics_engine",
        detail: `Opened from alert ${detUid} (${primaryRule.rule_name}) on ${params.sourceCode}.`,
      },
    ];
    const incInfo = db
      .prepare(
        `INSERT INTO security_incidents
         (incident_uid, title, node_id, detection_id, simulation_session_id, severity, status, risk_score,
          timeline_json, campaign_uid, source_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        incidentUid,
        `${threatCategory} on ${params.sourceCode}`,
        params.sourceNodeId,
        detectionId,
        params.sessionId ?? null,
        scored.severity,
        scored.riskScore,
        JSON.stringify(initTl),
        params.campaignUid ?? null,
        matchedCorrs.length > 0 ? "ioc_and_rule" : primaryRule.rule_type,
        now,
        now,
      );
    incidentId = Number(incInfo.lastInsertRowid);
    if (params.sessionId) {
      db.prepare("UPDATE simulation_sessions SET incidents_created = incidents_created + 1 WHERE id = ?").run(params.sessionId);
    }
  }

  db.prepare("UPDATE threat_detections SET incident_id = ? WHERE id = ?").run(incidentId, detectionId);
  const p5Uid = ensureLinkedPhase5Incident(db, incidentId, { campaignUid: params.campaignUid });
  const inv = investigateLegacyIncident(db, incidentId, { persistP5Assessment: true });
  const mergedIncidentRisk = Math.max(inv.risk_score, scored.riskScore);
  db.prepare("UPDATE security_incidents SET risk_score = ? WHERE id = ?").run(mergedIncidentRisk, incidentId);
  db.prepare("UPDATE phase5_incidents SET risk_score = ? WHERE incident_uid = ?").run(mergedIncidentRisk, p5Uid);

  const nextNodeStatus = updateAssetThreatPosture(db, params.sourceNodeId, scored.severity, detUid);

  if (params.sessionId) {
    db.prepare(
      "UPDATE simulation_sessions SET events_processed = events_processed + 1, detections_created = detections_created + 1 WHERE id = ?",
    ).run(params.sessionId);
  }

  auditLog(db, {
    actor: "detection_analytics_engine",
    action: "detection.alert_created",
    targetType: "threat_detection",
    targetId: detUid,
    details: {
      incident_uid: incidentUid,
      node_code: params.sourceCode,
      destination_node_code: destLabel,
      rule_uid: primaryRule.rule_uid,
      severity: scored.severity,
      risk_score: scored.riskScore,
      confidence: scored.confidence,
      originating_event_uid: originatingEventUid,
    },
  });

  if (emitEvents && eventBus) {
    eventBus.publish(
      {
        event_type: "detection",
        channel: "detection",
        source_module: "detection_analytics_engine",
        entity_type: "threat_detection",
        entity_id: detUid,
        severity: scored.severity,
        simulation_session_id: params.sessionId ?? null,
        payload: {
          action: "created",
          detection_uid: detUid,
          incident_id: incidentId,
          incident_uid: incidentUid,
          node_code: params.sourceCode,
          destination_node_code: destLabel,
          severity: scored.severity,
          risk_score: scored.riskScore,
          confidence: scored.confidence,
          rule_uid: primaryRule.rule_uid,
          rule_name: primaryRule.rule_name,
          threat_category: threatCategory,
          anomaly_score: detectorResult.anomaly_score,
          originating_event_uid: originatingEventUid,
        },
      },
      db,
    );
    eventBus.publish(
      {
        event_type: "node",
        channel: "node",
        source_module: "detection_analytics_engine",
        entity_type: "network_node",
        entity_id: params.sourceCode,
        severity: scored.severity,
        payload: {
          node_id: params.sourceNodeId,
          code: params.sourceCode,
          status: nextNodeStatus,
        },
      },
      db,
    );
    eventBus.publish(
      {
        event_type: "incident",
        channel: "incident",
        source_module: "detection_analytics_engine",
        entity_type: "security_incident",
        entity_id: incidentUid,
        severity: scored.severity,
        payload: { incident_id: incidentId, incident_uid: incidentUid, p5_incident_uid: p5Uid, node_code: params.sourceCode },
      },
      db,
    );
  }

  return {
    detection: {
      id: detectionId,
      detection_uid: detUid,
      severity: scored.severity,
      rule_uid: primaryRule.rule_uid,
      risk_score: scored.riskScore,
      suppressed_count: 0,
    },
    incident: { id: incidentId, incident_uid: incidentUid, p5_incident_uid: p5Uid },
    anomaly: true,
    suppressed: false,
    suppressed_by_alert_uid: null,
  };
}

export function attachDetectionEngineToEventBus(db: SqliteDb, eventBus: SharedEventBus): void {
  if (busAttachedDbs.has(eventBus)) return;
  busAttachedDbs.add(eventBus);
  ensureDefaultDetectionRules(db);

  eventBus.subscribe((record: DomainEventRecord) => {
    if (record.event_type !== "telemetry") return;
    const evUid = String(record.payload?.event_uid ?? record.entity_id ?? "");
    const pending = pendingTelemetryInputs.get(evUid);
    if (pending) {
      pendingTelemetryInputs.delete(evUid);
      const outcome = runCoreDetectionPipeline(db, pending, record.event_uid);
      recordBusOutcome(evUid, outcome);
      return;
    }

    const telemetryEventId = Number(record.payload?.telemetry_event_id ?? 0);
    if (!telemetryEventId) return;

    const telRow = db
      .prepare(
        "SELECT t.*, s.code AS src_code, d.code AS dst_code FROM telemetry_events t JOIN network_nodes s ON t.source_node_id = s.id LEFT JOIN network_nodes d ON t.destination_node_id = d.id WHERE t.id = ?",
      )
      .get(telemetryEventId) as Record<string, unknown> | undefined;
    if (!telRow) return;

    const outcome = runCoreDetectionPipeline(
      db,
      {
        eventId: telemetryEventId,
        eventUid: String(telRow.event_uid),
        timestamp: String(telRow.timestamp),
        sourceNodeId: Number(telRow.source_node_id),
        sourceCode: String(telRow.src_code),
        destinationNodeId: telRow.destination_node_id ? Number(telRow.destination_node_id) : null,
        destinationCode: telRow.dst_code ? String(telRow.dst_code) : null,
        sourceIp: telRow.source_ip ? String(telRow.source_ip) : null,
        destinationIp: telRow.destination_ip ? String(telRow.destination_ip) : null,
        destinationPort:
          telRow.destination_port !== null && telRow.destination_port !== undefined ? Number(telRow.destination_port) : null,
        protocol: telRow.protocol ? String(telRow.protocol) : null,
        observableDomain: telRow.observable_domain ? String(telRow.observable_domain) : null,
        observableUrl: telRow.observable_url ? String(telRow.observable_url) : null,
        fileHash: telRow.file_hash ? String(telRow.file_hash) : null,
        policyStatus: telRow.policy_status ? String(telRow.policy_status) : null,
        scenarioTag: String(telRow.scenario_tag ?? "normal"),
        campaignUid: telRow.campaign_uid ? String(telRow.campaign_uid) : null,
        sessionId: telRow.simulation_session_id ? Number(telRow.simulation_session_id) : null,
        eventBus,
        emitEvents: true,
      },
      record.event_uid,
    );
    recordBusOutcome(String(telRow.event_uid), outcome);
  });
}

export function persistDetectionAndIncident(db: SqliteDb, params: TelemetryPipelineParams): PipelineProcessOutcome {
  if (params.eventBus) {
    attachDetectionEngineToEventBus(db, params.eventBus);
    pendingTelemetryInputs.set(params.eventUid, params);

    const busRecord = params.eventBus.publish(
      {
        event_type: "telemetry",
        channel: "telemetry",
        source_module: "telemetry_pipeline",
        entity_type: "telemetry_event",
        entity_id: params.eventUid,
        severity: params.policyStatus === "prohibited" ? "MEDIUM" : "INFO",
        simulation_session_id: params.sessionId ?? null,
        payload: {
          telemetry_event_id: params.eventId,
          event_uid: params.eventUid,
          node_code: params.sourceCode,
          destination_node_id: params.destinationNodeId ?? null,
          destination_node_code: params.destinationCode ?? null,
          protocol: params.protocol ?? null,
          destination_port: params.destinationPort ?? null,
          scenario_tag: params.scenarioTag,
          policy_status: params.policyStatus ?? null,
          timestamp: params.timestamp,
        },
      },
      db,
    );

    const outcome = consumeBusDetectionOutcome(params.eventUid);
    if (outcome) return outcome;
    return runCoreDetectionPipeline(db, params, busRecord.event_uid);
  }

  return runCoreDetectionPipeline(db, params, params.originatingEventUid ?? `EVB-LOCAL-${params.eventUid}`);
}

export function formatThreatDetectionRow(db: SqliteDb, d: Record<string, unknown>) {
  const evidence = parseJsonSafe<Record<string, unknown>>(d.evidence_json as string, {});
  const riskBreakdown = parseJsonSafe<Record<string, number>>(d.risk_breakdown_json as string, {});
  const matchedRules = parseJsonSafe<Array<Record<string, unknown>>>(d.matched_rules_json as string, []);
  const featureContrib = parseJsonSafe<Record<string, unknown>>(d.feature_contributions_json as string, {});
  const expDetails = parseJsonSafe<Record<string, unknown>>(d.explanation_details_json as string, {});

  const srcNodeId = Number(d.node_id);
  const dstNodeId = d.destination_node_id ? Number(d.destination_node_id) : null;
  const linkedIncId = d.incident_id ? Number(d.incident_id) : null;

  const relatedIncidents = (
    db
      .prepare(
        `SELECT DISTINCT i.id, i.incident_uid, i.p5_incident_uid, i.title, i.status, i.severity, i.risk_score, n.code AS node_code
         FROM security_incidents i
         JOIN network_nodes n ON i.node_id = n.id
         WHERE i.id = ? OR i.node_id = ? OR (? IS NOT NULL AND i.node_id = ?)
         ORDER BY CASE WHEN i.id = ? THEN 0 ELSE 1 END, i.id DESC
         LIMIT 5`,
      )
      .all(linkedIncId ?? -1, srcNodeId, dstNodeId, dstNodeId ?? -1, linkedIncId ?? -1) as Array<Record<string, unknown>>
  ).map((inc) => ({
    id: Number(inc.id),
    incident_uid: String(inc.incident_uid),
    p5_incident_uid: inc.p5_incident_uid ? String(inc.p5_incident_uid) : null,
    title: String(inc.title),
    status: String(inc.status),
    severity: String(inc.severity),
    risk_score: Number(inc.risk_score),
    node_code: String(inc.node_code),
  }));

  return {
    id: Number(d.id),
    detection_uid: String(d.detection_uid),
    telemetry_event_id: Number(d.telemetry_event_id),
    node_id: srcNodeId,
    node_code: String(d.node_code ?? ""),
    node_name: String(d.node_name ?? ""),
    source_ip: d.source_ip ? String(d.source_ip) : (evidence.source_ip ? String(evidence.source_ip) : null),
    destination_node_id: dstNodeId,
    destination_node_code: d.dest_node_code ? String(d.dest_node_code) : null,
    destination_node_name: d.dest_node_name ? String(d.dest_node_name) : null,
    destination_ip: d.destination_ip ? String(d.destination_ip) : (evidence.destination_ip ? String(evidence.destination_ip) : null),
    destination_port: d.destination_port !== null && d.destination_port !== undefined ? Number(d.destination_port) : null,
    protocol: d.protocol ? String(d.protocol) : (evidence.protocol ? String(evidence.protocol) : null),
    detected_at: String(d.detected_at),
    last_seen_at: d.last_seen_at ? String(d.last_seen_at) : String(d.detected_at),
    model_name: String(d.model_name),
    model_version: String(d.model_version),
    anomaly_score: Number(d.anomaly_score),
    threshold: Number(d.threshold),
    confidence: Number(d.confidence),
    confidence_definition: String(d.confidence_definition),
    signal_agreement: evidence.signal_agreement ? String(evidence.signal_agreement) : null,
    is_anomaly: Boolean(d.is_anomaly),
    threat_category: String(d.threat_category),
    severity: String(d.severity),
    risk_score: Number(d.risk_score ?? 50),
    risk_breakdown: riskBreakdown,
    rule_uid: d.rule_uid ? String(d.rule_uid) : null,
    rule_name: d.rule_name ? String(d.rule_name) : null,
    rule_type: d.rule_type ? String(d.rule_type) : null,
    matched_rules: matchedRules,
    explanation: String(d.explanation),
    classification_reason: String(d.classification_reason),
    evidence,
    recommended_investigation: String(d.recommended_investigation ?? ""),
    feature_contributions: featureContrib,
    calibrated_probability:
      d.calibrated_probability !== null && d.calibrated_probability !== undefined ? Number(d.calibrated_probability) : null,
    risk_band: d.risk_band ? String(d.risk_band) : null,
    conditioning_scope: d.conditioning_scope ? String(d.conditioning_scope) : null,
    conditioning_fallback_used: Boolean(d.conditioning_fallback_used),
    is_ml_fallback: Boolean(d.is_ml_fallback),
    explanation_details: expDetails,
    incident_id: linkedIncId,
    related_incidents: relatedIncidents,
    alert_status: String(d.alert_status ?? "open"),
    acknowledged_by: d.acknowledged_by ? String(d.acknowledged_by) : null,
    acknowledged_at: d.acknowledged_at ? String(d.acknowledged_at) : null,
    acknowledgement_note: d.acknowledgement_note ? String(d.acknowledgement_note) : null,
    suppressed_count: Number(d.suppressed_count ?? 0),
    originating_event_uid: d.originating_event_uid ? String(d.originating_event_uid) : null,
  };
}
