import type { Settings } from "./config.js";
import type { SqliteDb } from "./db/sqlite.js";
import type { SharedEventBus } from "./events/bus.js";
import { getPhase5MLAdapter } from "./ml/conditionedMahalanobis.js";
import { generateEventFeatures } from "./ml/featureSchema.js";
import { getDetector } from "./ml/isolationDetector.js";
import { attachDetectionEngineToEventBus, persistDetectionAndIncident, evaluateEventWithUnifiedML } from "./services/detectionPipeline.js";
import { ensureDefaultDetectionRules } from "./services/detectionRules.js";
import { ensureDefaultPlaybooks } from "./services/soarPlaybooks.js";
import { approveLegacyContainment, recoverLegacyNode } from "./services/responseOrchestrator.js";
import { enrichIndicator, ingestIOC } from "./services/threatIntel.js";
import { ensureDefaultScenarios } from "./simulation/scenarios.js";
import { classifyConnections, ensureDefaultPolicies } from "./twin/policy.js";
import { seedEnterpriseTwin } from "./twin/topology.js";
import { SeededRng, roundTo, uid, utcNowIso } from "./utils/security.js";

const HISTORICAL_SCENARIOS: ReadonlyArray<readonly [string, string, "contained" | "recovered" | "open"]> = [
  ["credential_storm", "NS-SRV-003", "contained"],
  ["exfiltration_surge", "NS-CLD-002", "recovered"],
  ["resource_hijack", "NS-EPT-014", "open"],
];

const SEEDED_INDICATORS = [
  { ioc_type: "ipv4" as const, value: "198.51.100.42", severity: "HIGH" as const, confidence: 0.94, tags: ["c2", "synthetic"] },
  { ioc_type: "ipv4" as const, value: "203.0.113.77", severity: "CRITICAL" as const, confidence: 0.91, tags: ["exfiltration", "synthetic"] },
  { ioc_type: "ipv4" as const, value: "192.0.2.88", severity: "MEDIUM" as const, confidence: 0.78, tags: ["scanner", "synthetic"] },
  { ioc_type: "domain" as const, value: "c2-sim.nexus.invalid", severity: "CRITICAL" as const, confidence: 0.95, tags: ["c2", "beacon"] },
  { ioc_type: "domain" as const, value: "exfil-drop.nexus.invalid", severity: "HIGH" as const, confidence: 0.89, tags: ["exfiltration"] },
  { ioc_type: "domain" as const, value: "pool-sim.nexus.invalid", severity: "MEDIUM" as const, confidence: 0.82, tags: ["cryptomining"] },
];

export function ensureSeeded(db: SqliteDb, settings: Settings, seed = 42, eventBus?: SharedEventBus): void {
  const existing = (db.prepare("SELECT COUNT(*) as c FROM network_nodes").get() as { c: number }).c;
  if (existing > 0) {
    ensureDefaultScenarios(db);
    ensureDefaultDetectionRules(db);
    ensureDefaultPlaybooks(db);
    return;
  }

  if (eventBus) {
    attachDetectionEngineToEventBus(db, eventBus);
  }
  ensureDefaultDetectionRules(db);
  ensureDefaultPlaybooks(db);

  // Warm deterministic ML ensembles on boot
  getDetector();
  getPhase5MLAdapter();

  seedEnterpriseTwin(db, seed);
  ensureDefaultPolicies(db);
  classifyConnections(db, { batchSize: 500, reevaluate: true });
  ensureDefaultScenarios(db);

  // Seed default synthetic IOC indicators + simulated enrichments
  for (const ioc of SEEDED_INDICATORS) {
    const res = ingestIOC(db, ioc, "seed-bootstrap");
    enrichIndicator(db, res.indicator.indicator_uid, "seed-bootstrap");
  }

  // Seed historical normal + anomaly telemetry
  const rng = new SeededRng(seed + 100);
  const nodes = db.prepare("SELECT * FROM network_nodes ORDER BY id ASC").all() as Array<Record<string, unknown>>;
  const byCode = new Map(nodes.map((n) => [String(n.code), n]));
  const nowMs = Date.now();
  const protos = ["HTTPS", "TLS", "gRPC", "SSH", "DNS", "PostgreSQL"];

  const insTel = db.prepare(
    `INSERT INTO telemetry_events
     (event_uid, timestamp, source_node_id, destination_node_id, traffic_bytes, connection_frequency,
      failed_connections, auth_failures, cpu_utilization, memory_utilization, packet_loss_pct, bytes_out_ratio,
      duration_ms, protocol, source_ip, destination_ip, scenario_tag, synthetic_label, ground_truth_category, is_policy_violation)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  );

  for (let i = 0; i < 240; i += 1) {
    const src = rng.pick(nodes);
    const dst = rng.pick(nodes);
    const ts = new Date(nowMs - rng.int(0, 360) * 60_000).toISOString();
    const f = generateEventFeatures("normal", String(src.node_type), rng, 1.0);
    insTel.run(
      uid("EVT"),
      ts,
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
      rng.pick(protos),
      String(src.synthetic_ip),
      String(dst.synthetic_ip),
      "normal",
      "normal",
      "Normal activity",
    );
  }

  for (let idx = 0; idx < HISTORICAL_SCENARIOS.length; idx += 1) {
    const [scenario, code, finalStatus] = HISTORICAL_SCENARIOS[idx];
    const target = byCode.get(code) ?? nodes[10 + idx];
    const gw = nodes[0];
    const ts = new Date(nowMs - (150 - idx * 40) * 60_000).toISOString();
    const f = generateEventFeatures(scenario, String(target.node_type), rng, 1.8);
    const evUid = uid("EVT");
    const info = insTel.run(
      evUid,
      ts,
      target.id as number,
      gw.id as number,
      f.traffic_bytes,
      f.connection_frequency,
      f.failed_connections,
      f.auth_failures,
      f.cpu_utilization,
      f.memory_utilization,
      f.packet_loss_pct,
      f.bytes_out_ratio,
      roundTo(rng.uniform(60, 290), 2),
      "HTTPS",
      String(target.synthetic_ip),
      String(gw.synthetic_ip),
      scenario,
      "anomalous",
      scenario,
    );

    const { detectorResult, classification, mlMeta } = evaluateEventWithUnifiedML(f, {
      nodeType: String(target.node_type),
      nodeCriticality: Number(target.criticality),
      scenarioTag: scenario,
    });

    const out = persistDetectionAndIncident(db, {
      eventId: Number(info.lastInsertRowid),
      eventUid: evUid,
      timestamp: ts,
      sourceNodeId: Number(target.id),
      sourceCode: String(target.code),
      destinationNodeId: Number(gw.id),
      destinationCode: String(gw.code),
      sourceIp: String(target.synthetic_ip),
      destinationIp: "198.51.100.42",
      destinationPort: 443,
      protocol: "HTTPS",
      scenarioTag: scenario,
      features: f,
      detectorResult,
      classification,
      mlMeta,
      eventBus,
      emitEvents: Boolean(eventBus),
    });

    if (out.incident && (finalStatus === "contained" || finalStatus === "recovered")) {
      const token = settings.analystApiKey || undefined;
      approveLegacyContainment(
        db,
        settings,
        {
          incidentId: out.incident.id,
          approvalToken: token,
          actor: "soc-analyst",
          note: "Historical synthetic containment seeded for baseline demonstration.",
        },
        undefined,
        false,
      );
      if (finalStatus === "recovered") {
        recoverLegacyNode(
          db,
          settings,
          {
            incidentId: out.incident.id,
            approvalToken: token,
            actor: "soc-analyst",
            note: "Historical synthetic recovery completed.",
          },
          undefined,
          false,
        );
      }
    }
  }

  // Initial idle simulation session
  db.prepare(
    `INSERT INTO simulation_sessions
     (session_uid, name, status, scenario, target_node_code, seed, intensity, tick_seconds, events_processed, detections_created, incidents_created, created_at)
     VALUES (?, 'Initial Enterprise Sandbox', 'idle', 'credential_storm', 'NS-SRV-003', ?, 1.6, ?, 243, 3, 3, ?)`,
  ).run(uid("SIM"), seed, settings.simulationTickSeconds, utcNowIso());
}

export function resetAndReseed(db: SqliteDb, settings: Settings, seed = 42, eventBus?: SharedEventBus): void {
  db.exec(`
    DELETE FROM phase5_response_executions;
    DELETE FROM phase5_assessments;
    DELETE FROM phase5_incidents;
    DELETE FROM threat_correlations;
    DELETE FROM ioc_enrichments;
    DELETE FROM threat_indicators;
    DELETE FROM threat_intel_sources;
    DELETE FROM response_actions;
    DELETE FROM ai_recommendations;
    DELETE FROM risk_assessments;
    DELETE FROM security_incidents;
    DELETE FROM threat_detections;
    DELETE FROM telemetry_events;
    DELETE FROM telemetry_datasets;
    DELETE FROM simulation_sessions;
    DELETE FROM segmentation_policies;
    DELETE FROM network_connections;
    DELETE FROM network_nodes;
    DELETE FROM network_subnets;
    DELETE FROM network_zones;
    DELETE FROM departments;
    DELETE FROM topology_metadata;
    DELETE FROM platform_events;
    DELETE FROM soar_playbook_runs;
    DELETE FROM soar_sandbox_controls;
    DELETE FROM segmentation_policies WHERE rule_uid LIKE 'SOAR-FW-%';
    UPDATE soar_playbooks SET runs_count = 0;
    UPDATE detection_rules SET hits_count = 0, suppressed_count = 0;
  `);
  ensureSeeded(db, settings, seed, eventBus);
}
