import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import type { DetectionResult } from "../ml/isolationDetector.js";
import { AppHttpError, type Severity, type TelemetryFeatures } from "../types.js";
import { clamp, parseJsonSafe, roundTo, sanitizeText, uid, utcNowIso } from "../utils/security.js";
import { auditLog } from "./audit.js";

export type DetectionRuleType = "threshold" | "signature" | "correlation" | "anomaly";

export interface DetectionRuleConditions {
  min_auth_failures?: number;
  min_conn_freq?: number;
  min_failed_conns?: number;
  min_bytes_out_ratio?: number;
  min_traffic_bytes?: number;
  min_cpu?: number;
  min_memory?: number;
  min_packet_loss?: number;
  require_policy_prohibited?: boolean;
  blocked_ports?: number[];
  min_window_events?: number;
  min_distinct_categories?: number;
  require_ioc_or_multi_signal?: boolean;
  anomaly_threshold?: number;
  min_confidence?: number;
}

export interface DetectionRuleRecord {
  id: number;
  rule_uid: string;
  name: string;
  description: string;
  rule_type: DetectionRuleType;
  category: string;
  severity: Severity;
  enabled: boolean;
  priority: number;
  conditions: DetectionRuleConditions;
  window_seconds: number;
  suppression_window_seconds: number;
  mitre_technique: string;
  recommended_investigation: string;
  hits_count: number;
  suppressed_count: number;
  is_builtin: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface RuleConditionMatch {
  metric: string;
  operator: string;
  threshold: number | string | boolean;
  observed: number | string | boolean;
  explanation: string;
}

export interface MatchedRuleResult {
  rule_uid: string;
  rule_name: string;
  rule_type: DetectionRuleType;
  category: string;
  severity: Severity;
  priority: number;
  mitre_technique: string;
  recommended_investigation: string;
  suppression_window_seconds: number;
  window_seconds: number;
  matched_conditions: RuleConditionMatch[];
  correlated_event_uids: string[];
  rule_score: number;
}

const VALID_RULE_TYPES = new Set<DetectionRuleType>(["threshold", "signature", "correlation", "anomaly"]);
const VALID_SEVERITIES = new Set<Severity>(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);

const BUILTIN_RULES: Array<
  Omit<
    DetectionRuleRecord,
    "id" | "hits_count" | "suppressed_count" | "is_builtin" | "created_by" | "created_at" | "updated_at"
  >
> = [
  {
    rule_uid: "RULE-CORR-LATERAL-CHAIN",
    name: "Multi-Signal Correlation & IOC Escalation",
    description:
      "Correlates active Threat Intel IOC matches or multiple suspicious events targeting an asset within the sliding correlation window.",
    rule_type: "correlation",
    category: "Correlated multi-signal intrusion",
    severity: "CRITICAL",
    enabled: true,
    priority: 10,
    conditions: {
      min_window_events: 2,
      min_distinct_categories: 1,
      require_ioc_or_multi_signal: true,
    },
    window_seconds: 600,
    suppression_window_seconds: 120,
    mitre_technique: "T1021 Remote Services / T1071 Application Layer Protocol",
    recommended_investigation:
      "Review correlated telemetry events in the sliding window, verify destination reachability from source asset, and check active Threat Intel IOC matches before containment.",
  },
  {
    rule_uid: "RULE-SIG-EXFIL",
    name: "High-Ratio Data Exfiltration Signature",
    description:
      "Detects asymmetric outbound data transfers combining sustained bytes_out_ratio and bulk egress traffic volume.",
    rule_type: "signature",
    category: "Unusual data transfer",
    severity: "CRITICAL",
    enabled: true,
    priority: 15,
    conditions: {
      min_bytes_out_ratio: 0.72,
      min_traffic_bytes: 50000,
    },
    window_seconds: 300,
    suppression_window_seconds: 90,
    mitre_technique: "T1041 Exfiltration Over C2 Channel",
    recommended_investigation:
      "Inspect destination IP/domain reputation, enumerate outbound connections from source asset to Data Vault stores, and stage egress blocking if unauthorized.",
  },
  {
    rule_uid: "RULE-THRESH-BRUTEFORCE",
    name: "Authentication Brute-Force Threshold",
    description:
      "Flags single-event or sliding-window authentication failure surges exceeding the configured failed logon threshold.",
    rule_type: "threshold",
    category: "Suspicious authentication activity",
    severity: "HIGH",
    enabled: true,
    priority: 20,
    conditions: {
      min_auth_failures: 8,
    },
    window_seconds: 300,
    suppression_window_seconds: 60,
    mitre_technique: "T1110 Brute Force",
    recommended_investigation:
      "Audit targeted service accounts on the destination asset, verify source IP origin, and confirm no valid credential compromise followed the burst.",
  },
  {
    rule_uid: "RULE-SIG-POLICY",
    name: "Prohibited Segmentation Boundary Traversal",
    description:
      "Detects cross-zone traffic traversing a prohibited network segmentation rule between Digital Twin trust zones.",
    rule_type: "signature",
    category: "Segmentation policy violation",
    severity: "HIGH",
    enabled: true,
    priority: 25,
    conditions: {
      require_policy_prohibited: true,
    },
    window_seconds: 300,
    suppression_window_seconds: 90,
    mitre_technique: "T1021 / T1570 Lateral Tool Transfer",
    recommended_investigation:
      "Inspect segmentation policy rule binding for the source-to-destination zone pair and verify whether legacy firewall exceptions require tightening.",
  },
  {
    rule_uid: "RULE-SIG-RESOURCE",
    name: "Compute & Encryption Saturation Signature",
    description:
      "Detects abrupt CPU and memory exhaustion signatures characteristic of cryptojacking or ransomware file-encryption loops.",
    rule_type: "signature",
    category: "Abnormal resource utilization",
    severity: "HIGH",
    enabled: true,
    priority: 30,
    conditions: {
      min_cpu: 85,
      min_memory: 70,
    },
    window_seconds: 300,
    suppression_window_seconds: 60,
    mitre_technique: "T1486 Data Encrypted for Impact / T1496 Resource Hijacking",
    recommended_investigation:
      "Inspect active compute workloads on the asset, verify storage I/O anomalies, and isolate the node cleanly if ransomware staging is indicated.",
  },
  {
    rule_uid: "RULE-THRESH-FLOOD",
    name: "Connection Flood & Reconnaissance Threshold",
    description:
      "Identifies aggressive port scanning or East-West connection flooding across destination sockets.",
    rule_type: "threshold",
    category: "Unexpected connection patterns",
    severity: "MEDIUM",
    enabled: true,
    priority: 35,
    conditions: {
      min_conn_freq: 140,
      min_failed_conns: 15,
    },
    window_seconds: 300,
    suppression_window_seconds: 60,
    mitre_technique: "T1046 Network Service Discovery",
    recommended_investigation:
      "Examine enumerated destination ports and connection failure distribution; elevate monitoring level on ingress gateways.",
  },
  {
    rule_uid: "RULE-ML-BEHAVIORAL",
    name: "Behavioral ML Baseline Anomaly",
    description:
      "IsolationForest-TS and NodeTypeConditioned-Mahalanobis statistical deviation detector calibrated against normal telemetry baselines.",
    rule_type: "anomaly",
    category: "Behavioral ML anomaly",
    severity: "MEDIUM",
    enabled: true,
    priority: 60,
    conditions: {
      anomaly_threshold: 0.56,
      min_confidence: 0.52,
    },
    window_seconds: 300,
    suppression_window_seconds: 45,
    mitre_technique: "Behavioral Deviation Baseline",
    recommended_investigation:
      "Review top contributing telemetry features and conditioned z-score residuals against the asset type peer baseline.",
  },
];

export function formatDetectionRuleRow(r: Record<string, unknown>): DetectionRuleRecord {
  return {
    id: Number(r.id),
    rule_uid: String(r.rule_uid),
    name: String(r.name),
    description: String(r.description ?? ""),
    rule_type: (VALID_RULE_TYPES.has(String(r.rule_type) as DetectionRuleType)
      ? String(r.rule_type)
      : "threshold") as DetectionRuleType,
    category: String(r.category),
    severity: (VALID_SEVERITIES.has(String(r.severity) as Severity) ? String(r.severity) : "MEDIUM") as Severity,
    enabled: Boolean(r.enabled),
    priority: Number(r.priority ?? 50),
    conditions: parseJsonSafe<DetectionRuleConditions>(r.conditions_json as string, {}),
    window_seconds: Number(r.window_seconds ?? 300),
    suppression_window_seconds: Number(r.suppression_window_seconds ?? 60),
    mitre_technique: String(r.mitre_technique ?? ""),
    recommended_investigation: String(r.recommended_investigation ?? ""),
    hits_count: Number(r.hits_count ?? 0),
    suppressed_count: Number(r.suppressed_count ?? 0),
    is_builtin: Boolean(r.is_builtin),
    created_by: String(r.created_by ?? "system"),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

export function ensureDefaultDetectionRules(db: SqliteDb): void {
  const existing = new Set(
    (db.prepare("SELECT rule_uid FROM detection_rules").all() as Array<{ rule_uid: string }>).map((r) => r.rule_uid),
  );
  const now = utcNowIso();
  const ins = db.prepare(`
    INSERT INTO detection_rules
    (rule_uid, name, description, rule_type, category, severity, enabled, priority, conditions_json,
     window_seconds, suppression_window_seconds, mitre_technique, recommended_investigation,
     hits_count, suppressed_count, is_builtin, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, 'system', ?, ?)
  `);

  for (const r of BUILTIN_RULES) {
    if (existing.has(r.rule_uid)) continue;
    ins.run(
      r.rule_uid,
      r.name,
      r.description,
      r.rule_type,
      r.category,
      r.severity,
      r.enabled ? 1 : 0,
      r.priority,
      JSON.stringify(r.conditions),
      r.window_seconds,
      r.suppression_window_seconds,
      r.mitre_technique,
      r.recommended_investigation,
      now,
      now,
    );
    existing.add(r.rule_uid);
  }
}

export function listDetectionRules(db: SqliteDb): DetectionRuleRecord[] {
  ensureDefaultDetectionRules(db);
  const rows = db
    .prepare("SELECT * FROM detection_rules ORDER BY priority ASC, id ASC")
    .all() as Array<Record<string, unknown>>;
  return rows.map(formatDetectionRuleRow);
}

export function getDetectionRule(db: SqliteDb, ruleUid: string): DetectionRuleRecord {
  const row = db.prepare("SELECT * FROM detection_rules WHERE rule_uid = ?").get(ruleUid) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new AppHttpError(404, `Detection rule not found: ${ruleUid}`);
  return formatDetectionRuleRow(row);
}

export function createDetectionRule(
  db: SqliteDb,
  body: Record<string, unknown>,
  actor: string,
  eventBus?: SharedEventBus,
): DetectionRuleRecord {
  const ruleUidRaw = String(body.rule_uid ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
  const ruleUid = ruleUidRaw || uid("RULE-CUSTOM");
  const exists = db.prepare("SELECT id FROM detection_rules WHERE rule_uid = ?").get(ruleUid);
  if (exists) throw new AppHttpError(409, `Detection rule already exists: ${ruleUid}`);

  const ruleType = String(body.rule_type ?? "threshold") as DetectionRuleType;
  if (!VALID_RULE_TYPES.has(ruleType)) {
    throw new AppHttpError(422, `Invalid rule_type '${ruleType}'`);
  }
  const severity = String(body.severity ?? "HIGH").toUpperCase() as Severity;
  if (!VALID_SEVERITIES.has(severity)) {
    throw new AppHttpError(422, `Invalid severity '${severity}'`);
  }

  const name = sanitizeText(String(body.name ?? "Custom Detection Rule"), 120, "name");
  const description = sanitizeText(String(body.description ?? "User-configured detection rule"), 400, "description");
  const category = sanitizeText(String(body.category ?? "Anomalous network behavior"), 100, "category");
  const conditions = (typeof body.conditions === "object" && body.conditions ? body.conditions : {}) as DetectionRuleConditions;
  const windowSec = Math.max(10, Math.min(Number(body.window_seconds ?? 300), 86400));
  const suppSec = Math.max(0, Math.min(Number(body.suppression_window_seconds ?? 60), 3600));
  const priority = Math.max(1, Math.min(Number(body.priority ?? 45), 100));
  const mitre = sanitizeText(String(body.mitre_technique ?? "Custom Rule"), 120, "mitre_technique");
  const recInv = sanitizeText(
    String(
      body.recommended_investigation ??
        "Validate matching telemetry metrics on source and destination assets and review linked incidents.",
    ),
    500,
    "recommended_investigation",
  );
  const now = utcNowIso();

  db.prepare(`
    INSERT INTO detection_rules
    (rule_uid, name, description, rule_type, category, severity, enabled, priority, conditions_json,
     window_seconds, suppression_window_seconds, mitre_technique, recommended_investigation,
     hits_count, suppressed_count, is_builtin, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?)
  `).run(
    ruleUid,
    name,
    description,
    ruleType,
    category,
    severity,
    body.enabled === false ? 0 : 1,
    priority,
    JSON.stringify(conditions),
    windowSec,
    suppSec,
    mitre,
    recInv,
    actor,
    now,
    now,
  );

  const created = getDetectionRule(db, ruleUid);
  auditLog(db, {
    actor,
    action: "detection_rule.create",
    targetType: "detection_rule",
    targetId: ruleUid,
    details: { name, rule_type: ruleType, severity, conditions },
  });
  eventBus?.publish(
    {
      event_type: "detection",
      channel: "detection",
      source_module: "detection_rules",
      entity_type: "detection_rule",
      entity_id: ruleUid,
      severity: "INFO",
      payload: { action: "rule_created", rule: created },
    },
    db,
  );
  return created;
}

export function updateDetectionRule(
  db: SqliteDb,
  ruleUid: string,
  patch: Record<string, unknown>,
  actor: string,
  eventBus?: SharedEventBus,
): DetectionRuleRecord {
  const existing = getDetectionRule(db, ruleUid);
  const now = utcNowIso();

  const nextName = patch.name !== undefined ? sanitizeText(String(patch.name), 120, "name") : existing.name;
  const nextDesc =
    patch.description !== undefined ? sanitizeText(String(patch.description), 400, "description") : existing.description;
  const nextCat = patch.category !== undefined ? sanitizeText(String(patch.category), 100, "category") : existing.category;
  const nextSev =
    patch.severity !== undefined ? (String(patch.severity).toUpperCase() as Severity) : existing.severity;
  if (!VALID_SEVERITIES.has(nextSev)) {
    throw new AppHttpError(422, `Invalid severity '${nextSev}'`);
  }
  const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled;
  const nextPriority = patch.priority !== undefined ? clamp(Number(patch.priority), 1, 100) : existing.priority;
  const nextWindow =
    patch.window_seconds !== undefined ? clamp(Number(patch.window_seconds), 10, 86400) : existing.window_seconds;
  const nextSupp =
    patch.suppression_window_seconds !== undefined
      ? clamp(Number(patch.suppression_window_seconds), 0, 3600)
      : existing.suppression_window_seconds;
  const nextMitre =
    patch.mitre_technique !== undefined
      ? sanitizeText(String(patch.mitre_technique), 120, "mitre_technique")
      : existing.mitre_technique;
  const nextRec =
    patch.recommended_investigation !== undefined
      ? sanitizeText(String(patch.recommended_investigation), 500, "recommended_investigation")
      : existing.recommended_investigation;
  const nextConditions =
    typeof patch.conditions === "object" && patch.conditions
      ? ({ ...existing.conditions, ...(patch.conditions as DetectionRuleConditions) } as DetectionRuleConditions)
      : existing.conditions;

  db.prepare(`
    UPDATE detection_rules
    SET name = ?, description = ?, category = ?, severity = ?, enabled = ?, priority = ?,
        conditions_json = ?, window_seconds = ?, suppression_window_seconds = ?,
        mitre_technique = ?, recommended_investigation = ?, updated_at = ?
    WHERE rule_uid = ?
  `).run(
    nextName,
    nextDesc,
    nextCat,
    nextSev,
    nextEnabled ? 1 : 0,
    nextPriority,
    JSON.stringify(nextConditions),
    nextWindow,
    nextSupp,
    nextMitre,
    nextRec,
    now,
    ruleUid,
  );

  const updated = getDetectionRule(db, ruleUid);
  auditLog(db, {
    actor,
    action: "detection_rule.update",
    targetType: "detection_rule",
    targetId: ruleUid,
    details: { enabled: nextEnabled, severity: nextSev, suppression_window_seconds: nextSupp },
  });
  eventBus?.publish(
    {
      event_type: "detection",
      channel: "detection",
      source_module: "detection_rules",
      entity_type: "detection_rule",
      entity_id: ruleUid,
      severity: "INFO",
      payload: { action: "rule_updated", rule: updated },
    },
    db,
  );
  return updated;
}

export function deleteDetectionRule(
  db: SqliteDb,
  ruleUid: string,
  actor: string,
  eventBus?: SharedEventBus,
): { deleted: boolean; rule_uid: string } {
  const existing = getDetectionRule(db, ruleUid);
  if (existing.is_builtin) {
    throw new AppHttpError(400, "Built-in rules cannot be deleted; disable them via PATCH instead.");
  }
  db.prepare("DELETE FROM detection_rules WHERE rule_uid = ?").run(ruleUid);
  auditLog(db, {
    actor,
    action: "detection_rule.delete",
    targetType: "detection_rule",
    targetId: ruleUid,
    details: { name: existing.name },
  });
  eventBus?.publish(
    {
      event_type: "detection",
      channel: "detection",
      source_module: "detection_rules",
      entity_type: "detection_rule",
      entity_id: ruleUid,
      severity: "INFO",
      payload: { action: "rule_deleted", rule_uid: ruleUid },
    },
    db,
  );
  return { deleted: true, rule_uid: ruleUid };
}

interface RuleEvaluationInput {
  eventId: number;
  eventUid: string;
  timestamp: string;
  sourceNodeId: number;
  destinationNodeId?: number | null;
  destinationPort?: number | null;
  policyStatus?: string | null;
  features: TelemetryFeatures;
  detectorResult: DetectionResult;
  iocMatchCount: number;
  matchedIocValues: string[];
}

function collectNumericChecks(
  conditions: DetectionRuleConditions,
  features: TelemetryFeatures,
): RuleConditionMatch[] {
  const numericChecks: Array<{
    condVal: number | undefined;
    observed: number;
    metric: string;
    label: string;
  }> = [
    { condVal: conditions.min_auth_failures, observed: features.auth_failures, metric: "auth_failures", label: "Failed auth attempts" },
    { condVal: conditions.min_conn_freq, observed: features.connection_frequency, metric: "connection_frequency", label: "Connection rate" },
    { condVal: conditions.min_failed_conns, observed: features.failed_connections, metric: "failed_connections", label: "Failed connections" },
    { condVal: conditions.min_bytes_out_ratio, observed: features.bytes_out_ratio, metric: "bytes_out_ratio", label: "Outbound bytes ratio" },
    { condVal: conditions.min_traffic_bytes, observed: features.traffic_bytes, metric: "traffic_bytes", label: "Traffic volume (bytes)" },
    { condVal: conditions.min_cpu, observed: features.cpu_utilization, metric: "cpu_utilization", label: "CPU utilization %" },
    { condVal: conditions.min_memory, observed: features.memory_utilization, metric: "memory_utilization", label: "Memory utilization %" },
    { condVal: conditions.min_packet_loss, observed: features.packet_loss_pct, metric: "packet_loss_pct", label: "Packet loss %" },
  ];

  const matched: RuleConditionMatch[] = [];
  for (const chk of numericChecks) {
    if (chk.condVal === undefined) continue;
    if (chk.observed >= chk.condVal) {
      matched.push({
        metric: chk.metric,
        operator: ">=",
        threshold: chk.condVal,
        observed: roundTo(chk.observed, chk.metric === "bytes_out_ratio" ? 3 : 1),
        explanation: `${chk.label} (${roundTo(chk.observed, chk.metric === "bytes_out_ratio" ? 3 : 1)}) exceeded configured threshold (${chk.condVal}).`,
      });
    }
  }
  return matched;
}

function getWindowTelemetryStats(db: SqliteDb, sourceNodeId: number, timestamp: string, windowSeconds: number) {
  const cutoffIso = new Date(new Date(timestamp).getTime() - windowSeconds * 1000).toISOString();
  const rows = db
    .prepare(
      `SELECT event_uid, scenario_tag, synthetic_label, auth_failures, connection_frequency
       FROM telemetry_events
       WHERE source_node_id = ? AND timestamp >= ? AND timestamp <= ?
       ORDER BY timestamp DESC LIMIT 40`,
    )
    .all(sourceNodeId, cutoffIso, timestamp) as Array<{
    event_uid: string;
    scenario_tag: string;
    synthetic_label: string;
    auth_failures: number;
    connection_frequency: number;
  }>;

  const nonNormal = rows.filter((r) => r.synthetic_label !== "normal");
  const distinctTags = new Set(nonNormal.map((r) => r.scenario_tag));
  const totalAuthFailures = rows.reduce((acc, r) => acc + Number(r.auth_failures ?? 0), 0);

  return {
    windowEventUids: rows.map((r) => r.event_uid).slice(0, 10),
    nonNormalCount: nonNormal.length,
    distinctCategoryCount: distinctTags.size,
    totalAuthFailures,
  };
}

export function evaluateDetectionRules(db: SqliteDb, input: RuleEvaluationInput): MatchedRuleResult[] {
  const rules = listDetectionRules(db).filter((r) => r.enabled);
  const matches: MatchedRuleResult[] = [];
  const winCache = new Map<number, ReturnType<typeof getWindowTelemetryStats>>();

  const getWin = (windowSec: number) => {
    let cached = winCache.get(windowSec);
    if (!cached) {
      cached = getWindowTelemetryStats(db, input.sourceNodeId, input.timestamp, windowSec);
      winCache.set(windowSec, cached);
    }
    return cached;
  };

  for (const rule of rules) {
    const cond = rule.conditions;
    const matchedConditions: RuleConditionMatch[] = [];
    let correlatedEventUids: string[] = [];

    if (rule.rule_type === "threshold" || rule.rule_type === "signature") {
      const configuredNumericKeys = [
        cond.min_auth_failures,
        cond.min_conn_freq,
        cond.min_failed_conns,
        cond.min_bytes_out_ratio,
        cond.min_traffic_bytes,
        cond.min_cpu,
        cond.min_memory,
        cond.min_packet_loss,
      ].filter((v) => v !== undefined).length;

      const numericHits = collectNumericChecks(cond, input.features);
      if (cond.require_policy_prohibited && input.policyStatus === "prohibited") {
        matchedConditions.push({
          metric: "policy_status",
          operator: "==",
          threshold: "prohibited",
          observed: input.policyStatus,
          explanation: "Traffic crossed a prohibited zone segmentation boundary.",
        });
      }
      if (cond.blocked_ports?.length && input.destinationPort && cond.blocked_ports.includes(input.destinationPort)) {
        matchedConditions.push({
          metric: "destination_port",
          operator: "in",
          threshold: cond.blocked_ports.join(","),
          observed: input.destinationPort,
          explanation: `Connection targeted restricted port ${input.destinationPort}.`,
        });
      }

      if (rule.rule_type === "signature") {
        // Signatures require all configured conditions to match jointly
        const totalRequired =
          configuredNumericKeys +
          (cond.require_policy_prohibited ? 1 : 0) +
          (cond.blocked_ports?.length ? 1 : 0);
        if (totalRequired > 0 && numericHits.length + matchedConditions.length >= totalRequired) {
          matchedConditions.push(...numericHits);
        } else {
          matchedConditions.length = 0;
        }
      } else {
        // Threshold rules also check rolling window aggregate auth bursts if min_auth_failures is set
        matchedConditions.push(...numericHits);
        if (matchedConditions.length === 0 && cond.min_auth_failures !== undefined) {
          const win = getWin(rule.window_seconds);
          const winThresh = cond.min_auth_failures * 2.5;
          if (win.totalAuthFailures >= winThresh && input.features.auth_failures >= 3) {
            matchedConditions.push({
              metric: "window_auth_failures",
              operator: ">=",
              threshold: Math.round(winThresh),
              observed: Math.round(win.totalAuthFailures),
              explanation: `Cumulative authentication failures over ${rule.window_seconds}s window (${Math.round(win.totalAuthFailures)}) exceeded rolling threshold.`,
            });
            correlatedEventUids = win.windowEventUids;
          }
        }
      }
    } else if (rule.rule_type === "correlation") {
      const win = getWin(rule.window_seconds);
      correlatedEventUids = win.windowEventUids;
      if (input.iocMatchCount > 0) {
        matchedConditions.push({
          metric: "ioc_match_count",
          operator: ">=",
          threshold: 1,
          observed: input.iocMatchCount,
          explanation: `Correlated ${input.iocMatchCount} active Threat Intel IOC match(es): ${input.matchedIocValues.join(", ")}.`,
        });
      }
      const minEvents = cond.min_window_events ?? 2;
      const minCats = cond.min_distinct_categories ?? 1;
      if (
        win.nonNormalCount >= minEvents &&
        win.distinctCategoryCount >= minCats &&
        (input.detectorResult.is_anomaly || input.iocMatchCount > 0 || input.policyStatus === "prohibited")
      ) {
        matchedConditions.push({
          metric: "window_suspicious_events",
          operator: ">=",
          threshold: minEvents,
          observed: win.nonNormalCount,
          explanation: `Observed ${win.nonNormalCount} correlated anomalous events across ${win.distinctCategoryCount} pattern(s) within ${rule.window_seconds}s.`,
        });
      }
    } else if (rule.rule_type === "anomaly") {
      const thresh = cond.anomaly_threshold ?? input.detectorResult.threshold;
      const minConf = cond.min_confidence ?? 0.5;
      if (input.detectorResult.anomaly_score >= thresh && input.detectorResult.confidence >= minConf) {
        matchedConditions.push({
          metric: "anomaly_score",
          operator: ">=",
          threshold: thresh,
          observed: input.detectorResult.anomaly_score,
          explanation: `Behavioral ensemble score (${input.detectorResult.anomaly_score.toFixed(3)}) crossed rule threshold (${thresh}) with confidence ${input.detectorResult.confidence.toFixed(3)}.`,
        });
      }
    }

    if (matchedConditions.length > 0) {
      const sevWeight: Record<Severity, number> = { LOW: 18, MEDIUM: 24, HIGH: 30, CRITICAL: 35 };
      matches.push({
        rule_uid: rule.rule_uid,
        rule_name: rule.name,
        rule_type: rule.rule_type,
        category: rule.category,
        severity: rule.severity,
        priority: rule.priority,
        mitre_technique: rule.mitre_technique,
        recommended_investigation: rule.recommended_investigation,
        suppression_window_seconds: rule.suppression_window_seconds,
        window_seconds: rule.window_seconds,
        matched_conditions: matchedConditions,
        correlated_event_uids: correlatedEventUids,
        rule_score: sevWeight[rule.severity],
      });
    }
  }

  return matches.sort((a, b) => a.priority - b.priority);
}
