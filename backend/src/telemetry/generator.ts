import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import { SCENARIO_TO_CATEGORY, generateEventFeatures } from "../ml/featureSchema.js";
import { evaluateEventWithUnifiedML, persistDetectionAndIncident } from "../services/detectionPipeline.js";
import { evaluatePolicy } from "../twin/policy.js";
import { AppHttpError } from "../types.js";
import { SeededRng, parseJsonSafe, roundTo, uid, utcNowIso } from "../utils/security.js";

export const SINGLE_VECTOR_SCENARIOS = new Set([
  "normal",
  "credential_storm",
  "exfiltration_surge",
  "resource_hijack",
  "network_flood",
  "packet_loss_anomaly",
]);

export const CAMPAIGN_DEFINITIONS: Record<
  string,
  {
    name: string;
    description: string;
    stages: Array<{ stage_id: string; category: string; vector: string; severity: string }>;
  }
> = {
  multi_stage_apt_campaign: {
    name: "Multi-Stage APT Intrusion",
    description: "Coordinated reconnaissance, credential brute force, cross-zone lateral traversal, and Data Vault exfiltration.",
    stages: [
      { stage_id: "recon_probe", category: "Unexpected connection patterns", vector: "network_flood", severity: "MEDIUM" },
      { stage_id: "credential_harvest", category: "Suspicious authentication activity", vector: "credential_storm", severity: "HIGH" },
      { stage_id: "lateral_pivot", category: "Unexpected connection patterns", vector: "credential_storm", severity: "HIGH" },
      { stage_id: "vault_exfiltration", category: "Unusual data transfer", vector: "exfiltration_surge", severity: "CRITICAL" },
    ],
  },
  insider_exfil_campaign: {
    name: "Insider Data Exfiltration",
    description: "Escalated workstation database queries culminating in bulk outbound data staging.",
    stages: [
      { stage_id: "staged_discovery", category: "Suspicious authentication activity", vector: "credential_storm", severity: "MEDIUM" },
      { stage_id: "bulk_extraction", category: "Unusual data transfer", vector: "exfiltration_surge", severity: "CRITICAL" },
    ],
  },
  cloud_lateral_campaign: {
    name: "Cloud Fabric Lateral Movement",
    description: "Compromised ingress pod pivoting across internal core microservices.",
    stages: [
      { stage_id: "ingress_abuse", category: "Abnormal resource utilization", vector: "resource_hijack", severity: "HIGH" },
      { stage_id: "east_west_spread", category: "Unexpected connection patterns", vector: "network_flood", severity: "HIGH" },
    ],
  },
  ransomware_propagation_campaign: {
    name: "Simulated Ransomware Propagation",
    description: "Rapid resource consumption and high-rate East-West connection flooding across server tier.",
    stages: [
      { stage_id: "initial_payload", category: "Abnormal resource utilization", vector: "resource_hijack", severity: "HIGH" },
      { stage_id: "worm_spread", category: "Unexpected connection patterns", vector: "network_flood", severity: "CRITICAL" },
      { stage_id: "impact_saturation", category: "Anomalous network behavior", vector: "packet_loss_anomaly", severity: "CRITICAL" },
    ],
  },
};

const PROTOCOLS = ["HTTPS", "TLS", "gRPC", "SSH", "DNS", "PostgreSQL"] as const;
const PROTOCOL_PORTS: Record<string, number> = {
  HTTPS: 443,
  TLS: 443,
  gRPC: 8080,
  SSH: 22,
  DNS: 53,
  PostgreSQL: 5432,
};

export function generateTelemetryBatch(
  db: SqliteDb,
  opts: {
    count?: number;
    scenario?: string;
    targetNodeCode?: string | null;
    seed?: number;
    sessionId?: number | null;
    sourceIp?: string | null;
    destinationIp?: string | null;
    observableDomain?: string | null;
    fileHash?: string | null;
    intensity?: number;
    eventBus?: SharedEventBus;
    emitEvents?: boolean;
  },
) {
  const count = Math.max(1, Math.min(opts.count ?? 10, 100));
  const scenario = (opts.scenario ?? "normal").trim();
  const intensity = clampIntensity(opts.intensity ?? 1.6);

  let customScenario: Record<string, unknown> | undefined;
  if (!SINGLE_VECTOR_SCENARIOS.has(scenario) && !CAMPAIGN_DEFINITIONS[scenario]) {
    customScenario = db
      .prepare("SELECT * FROM simulation_scenarios WHERE scenario_key = ?")
      .get(scenario) as Record<string, unknown> | undefined;
    if (!customScenario) {
      throw new AppHttpError(422, `Unsupported scenario: ${scenario}`);
    }
  }

  const rng = new SeededRng(opts.seed ?? 42);
  const allNodes = db
    .prepare("SELECT * FROM network_nodes ORDER BY id ASC")
    .all() as Array<Record<string, unknown>>;
  if (allNodes.length === 0) throw new AppHttpError(400, "Network has not been seeded");

  const targetNode = opts.targetNodeCode
    ? allNodes.find((n) => n.code === opts.targetNodeCode)
    : undefined;
  if (opts.targetNodeCode && !targetNode) {
    throw new AppHttpError(422, `Unknown node code: ${opts.targetNodeCode}`);
  }

  const activeNodes = allNodes.filter((n) => n.status !== "isolated" && n.status !== "quarantined");
  const pool = activeNodes.length > 0 ? activeNodes : allNodes;

  // Map custom or campaign scenario to concrete attack feature vector
  let featureScenario = scenario;
  if (customScenario && !SINGLE_VECTOR_SCENARIOS.has(scenario)) {
    const cat = String(customScenario.expected_category ?? "");
    const catMap: Record<string, string> = {
      "Suspicious authentication activity": "credential_storm",
      "Unusual data transfer": "exfiltration_surge",
      "Abnormal resource utilization": "resource_hijack",
      "Unexpected connection patterns": "network_flood",
      "Anomalous network behavior": "packet_loss_anomaly",
    };
    featureScenario = catMap[cat] ?? "credential_storm";
  } else if (CAMPAIGN_DEFINITIONS[scenario]) {
    const stages = CAMPAIGN_DEFINITIONS[scenario].stages;
    featureScenario = stages[0]?.vector ?? "credential_storm";
  }

  const obsJson = customScenario
    ? parseJsonSafe<Record<string, string>>(customScenario.ioc_observables_json as string, {})
    : {};
  const effDestIp = opts.destinationIp || obsJson.destination_ip || null;
  const effDomain = opts.observableDomain || obsJson.domain || null;
  const effHash = opts.fileHash || obsJson.file_hash || null;

  let detectionsCreated = 0;
  let incidentsCreated = 0;
  let suppressedDuplicates = 0;
  const emitted: Array<Record<string, unknown>> = [];

  for (let i = 0; i < count; i += 1) {
    const source = targetNode ?? rng.pick(pool);
    const dest = rng.pick(pool);
    const proto = rng.pick(PROTOCOLS);
    const port = PROTOCOL_PORTS[proto] ?? 443;
    const timestamp = new Date(Date.now() + i * 2).toISOString();

    const isContainedInSim =
      opts.sessionId != null && (source.status === "isolated" || source.status === "quarantined");

    if (isContainedInSim) {
      const f = generateEventFeatures("normal", String(source.node_type), rng, 1.0);
      f.failed_connections = Math.min(500, f.failed_connections + 4);
      const evUid = uid("EVT");
      db.prepare(
        `INSERT INTO telemetry_events
         (event_uid, timestamp, source_node_id, destination_node_id, traffic_bytes, connection_frequency,
          failed_connections, auth_failures, cpu_utilization, memory_utilization, packet_loss_pct, bytes_out_ratio,
          duration_ms, protocol, destination_port, source_ip, destination_ip, observable_domain, file_hash,
          policy_status, simulation_session_id, scenario_tag, synthetic_label, is_policy_violation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'blocked', ?, ?, 'normal', 0)`,
      ).run(
        evUid,
        timestamp,
        source.id as number,
        dest.id as number,
        f.traffic_bytes,
        f.connection_frequency,
        f.failed_connections,
        f.auth_failures,
        f.cpu_utilization,
        f.memory_utilization,
        f.packet_loss_pct,
        f.bytes_out_ratio,
        roundTo(rng.uniform(20, 75), 2),
        proto,
        port,
        opts.sourceIp || String(source.synthetic_ip),
        effDestIp || String(dest.synthetic_ip),
        effDomain,
        effHash,
        opts.sessionId ?? null,
        `${scenario}:contained`,
      );
      if (opts.sessionId) {
        db.prepare("UPDATE simulation_sessions SET events_processed = events_processed + 1 WHERE id = ?").run(opts.sessionId);
      }
      emitted.push({
        event_uid: evUid,
        node_code: source.code,
        scenario,
        anomaly_score: 0.0,
        is_anomaly: false,
        severity: "LOW",
        detection_uid: null,
      });
      continue;
    }

    const features = generateEventFeatures(featureScenario, String(source.node_type), rng, intensity);
    const polEval = evaluatePolicy(db, {
      sourceNode: { id: Number(source.id), code: String(source.code), zone: String(source.zone) },
      destinationNode: { id: Number(dest.id), code: String(dest.code), zone: String(dest.zone) },
      protocol: proto,
      destinationPort: port,
    });

    const evUid = uid("EVT");
    const isAnomScenario = scenario !== "normal";
    const info = db
      .prepare(
        `INSERT INTO telemetry_events
         (event_uid, timestamp, source_node_id, destination_node_id, traffic_bytes, connection_frequency,
          failed_connections, auth_failures, cpu_utilization, memory_utilization, packet_loss_pct, bytes_out_ratio,
          duration_ms, protocol, destination_port, source_ip, destination_ip, observable_domain, file_hash,
          policy_status, simulation_session_id, scenario_tag, synthetic_label, ground_truth_category, is_policy_violation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        evUid,
        timestamp,
        source.id as number,
        dest.id as number,
        features.traffic_bytes,
        features.connection_frequency,
        features.failed_connections,
        features.auth_failures,
        features.cpu_utilization,
        features.memory_utilization,
        features.packet_loss_pct,
        features.bytes_out_ratio,
        roundTo(rng.uniform(35, 340), 2),
        proto,
        port,
        opts.sourceIp || String(source.synthetic_ip),
        effDestIp || String(dest.synthetic_ip),
        effDomain,
        effHash,
        polEval.policy_status,
        opts.sessionId ?? null,
        scenario,
        isAnomScenario ? "anomalous" : "normal",
        SCENARIO_TO_CATEGORY[featureScenario] ?? "Anomalous network behavior",
        polEval.policy_status === "prohibited" ? 1 : 0,
      );

    const { detectorResult, classification, mlMeta } = evaluateEventWithUnifiedML(features, {
      nodeType: String(source.node_type),
      nodeCriticality: Number(source.criticality),
      scenarioTag: scenario,
    });

    const out = persistDetectionAndIncident(db, {
      eventId: Number(info.lastInsertRowid),
      eventUid: evUid,
      timestamp,
      sourceNodeId: Number(source.id),
      sourceCode: String(source.code),
      destinationNodeId: Number(dest.id),
      destinationCode: String(dest.code),
      sourceIp: opts.sourceIp || String(source.synthetic_ip),
      destinationIp: effDestIp || String(dest.synthetic_ip),
      destinationPort: port,
      protocol: proto,
      observableDomain: effDomain,
      fileHash: effHash,
      policyStatus: polEval.policy_status,
      scenarioTag: scenario,
      sessionId: opts.sessionId ?? null,
      features,
      detectorResult,
      classification,
      mlMeta,
      eventBus: opts.eventBus,
      emitEvents: opts.emitEvents ?? true,
    });

    if (out.detection) detectionsCreated += 1;
    if (out.suppressed) suppressedDuplicates += 1;
    if (out.incident) incidentsCreated += 1;

    emitted.push({
      event_uid: evUid,
      node_code: source.code,
      destination_code: dest.code,
      scenario,
      anomaly_score: detectorResult.anomaly_score,
      is_anomaly: detectorResult.is_anomaly,
      severity: out.detection?.severity ?? classification.severity,
      detection_uid: out.detection?.detection_uid ?? null,
      suppressed: out.suppressed,
      suppressed_by_alert_uid: out.suppressed_by_alert_uid,
    });
  }

  return {
    generated: count,
    scenario,
    target_node_code: targetNode ? String(targetNode.code) : null,
    detections_created: detectionsCreated,
    suppressed_duplicates: suppressedDuplicates,
    incidents_created: incidentsCreated,
    model_version: "2.0.0-ts",
    events: emitted,
  };
}

export function telemetryStats(db: SqliteDb) {
  const total = (db.prepare("SELECT COUNT(*) as c FROM telemetry_events").get() as { c: number }).c;
  const normal = (db.prepare("SELECT COUNT(*) as c FROM telemetry_events WHERE synthetic_label = 'normal'").get() as { c: number }).c;
  const dets = (db.prepare("SELECT COUNT(*) as c FROM threat_detections WHERE is_anomaly = 1").get() as { c: number }).c;
  return {
    total_events: total,
    normal_events: normal,
    anomalous_scenario_events: Math.max(0, total - normal),
    ml_detections: dets,
    synthetic_only: true,
  };
}

export function generateAndPersistDataset(
  db: SqliteDb,
  opts: { name: string; seed?: number; normalCount?: number; anomalyCounts?: Record<string, number>; intensity?: number },
) {
  const datasetUid = uid("DS");
  const seed = opts.seed ?? 42;
  const rng = new SeededRng(seed);
  const normalCount = Math.max(0, opts.normalCount ?? 25);
  const nodes = db.prepare("SELECT * FROM network_nodes ORDER BY id ASC").all() as Array<Record<string, unknown>>;
  if (nodes.length === 0) throw new AppHttpError(400, "Topology not seeded");

  const labelDist: Record<string, number> = { normal: normalCount };
  let total = normalCount;

  const ins = db.prepare(
    `INSERT INTO telemetry_events
     (event_uid, timestamp, source_node_id, destination_node_id, traffic_bytes, connection_frequency,
      failed_connections, auth_failures, cpu_utilization, memory_utilization, packet_loss_pct, bytes_out_ratio,
      duration_ms, protocol, scenario_tag, synthetic_label, ground_truth_category, dataset_uid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  for (let i = 0; i < normalCount; i += 1) {
    const src = rng.pick(nodes);
    const dst = rng.pick(nodes);
    const f = generateEventFeatures("normal", String(src.node_type), rng, 1.0);
    ins.run(
      uid("EVT"),
      utcNowIso(),
      src.id as number,
      dst.id as number,
      f.traffic_bytes,
      f.connection_frequency,
      f.failed_connections,
      f.auth_failures,
      f.cpu_utilization,
      f.memory_utilization,
      f.packet_loss_pct,
      f.bytes_out_ratio,
      roundTo(rng.uniform(30, 220), 2),
      "TLS",
      "normal",
      "normal",
      "Normal activity",
      datasetUid,
    );
  }

  for (const [cat, cnt] of Object.entries(opts.anomalyCounts ?? {})) {
    const n = Math.max(0, cnt);
    labelDist[cat] = n;
    total += n;
    for (let i = 0; i < n; i += 1) {
      const src = rng.pick(nodes);
      const dst = rng.pick(nodes);
      const f = generateEventFeatures(cat, String(src.node_type), rng, opts.intensity ?? 1.8);
      ins.run(
        uid("EVT"),
        utcNowIso(),
        src.id as number,
        dst.id as number,
        f.traffic_bytes,
        f.connection_frequency,
        f.failed_connections,
        f.auth_failures,
        f.cpu_utilization,
        f.memory_utilization,
        f.packet_loss_pct,
        f.bytes_out_ratio,
        roundTo(rng.uniform(40, 320), 2),
        "HTTPS",
        cat,
        "anomalous",
        SCENARIO_TO_CATEGORY[cat] ?? cat,
        datasetUid,
      );
    }
  }

  db.prepare(
    `INSERT INTO telemetry_datasets (dataset_uid, name, generator_version, schema_version, seed, event_count, label_distribution_json, created_at)
     VALUES (?, ?, '3.5-ts', '1.0', ?, ?, ?, ?)`,
  ).run(datasetUid, opts.name, seed, total, JSON.stringify(labelDist), utcNowIso());

  return {
    dataset_uid: datasetUid,
    name: opts.name,
    seed,
    event_count: total,
    label_distribution: labelDist,
  };
}

export function generatePhase3Campaign(
  db: SqliteDb,
  opts: {
    scenarioId: string;
    sourceNodeCode?: string | null;
    targetNodeCode?: string | null;
    seed?: number;
    maxEvents?: number;
    intensity?: number;
    eventBus?: SharedEventBus;
  },
) {
  const defn = CAMPAIGN_DEFINITIONS[opts.scenarioId];
  if (!defn) throw new AppHttpError(422, `Unsupported campaign scenario_id: ${opts.scenarioId}`);

  const campaignUid = uid("CMP");
  const maxEvents = Math.max(4, Math.min(opts.maxEvents ?? 20, 200));
  const perStage = Math.max(1, Math.floor(maxEvents / defn.stages.length));
  let totalDetections = 0;

  for (const st of defn.stages) {
    const batch = generateTelemetryBatch(db, {
      count: perStage,
      scenario: st.vector,
      targetNodeCode: opts.sourceNodeCode || opts.targetNodeCode || undefined,
      seed: (opts.seed ?? 42) + st.stage_id.length,
      intensity: opts.intensity ?? 1.8,
      destinationIp: "198.51.100.42",
      observableDomain: "c2-sim.nexus.invalid",
      eventBus: opts.eventBus,
    });
    totalDetections += batch.detections_created;
  }

  return {
    campaign_uid: campaignUid,
    scenario_id: opts.scenarioId,
    name: defn.name,
    stages_executed: defn.stages.map((s) => s.stage_id),
    detections_created: totalDetections,
  };
}

function clampIntensity(v: number): number {
  return Math.max(0.5, Math.min(5.0, v));
}
