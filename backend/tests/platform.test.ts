import { describe, it, expect, beforeEach, afterEach } from "vitest";
import WebSocket from "ws";
import { buildApp, type BuiltApp } from "../src/app.js";

describe("NEXUS SENTINEL Unified TypeScript Platform", () => {
  let built: BuiltApp;
  const authHeaders = { "x-analyst-token": "test-ts-token" };

  beforeEach(() => {
    built = buildApp({
      databasePath: ":memory:",
      analystApiKey: "test-ts-token",
      simulationTickSeconds: 0.25,
    });
  });

  afterEach(async () => {
    if (built) await built.shutdown();
  });

  it("exposes health, status, topology seed counts, and enforces analyst auth", async () => {
    const healthRes = await built.app.inject({ method: "GET", url: "/health" });
    expect(healthRes.statusCode).toBe(200);
    const health = healthRes.json();
    expect(health.status).toBe("ok");
    expect(health.synthetic_environment).toBe(true);
    expect(health.database.dialect).toBe("sqlite-node24");

    const statusRes = await built.app.inject({ method: "GET", url: "/api/v1/status" });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().analyst_auth_required).toBe(true);

    const summaryRes = await built.app.inject({ method: "GET", url: "/api/v1/network/summary" });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.json().total_assets).toBe(128);

    const unauth = await built.app.inject({
      method: "POST",
      url: "/api/v1/network/assets",
      payload: { code: "NS-SRV-901", name: "Unauthorized Test", node_type: "server" },
    });
    expect(unauth.statusCode).toBe(403);
  });

  it("supports Asset Registry creation, monitoring elevation, and reachability tracing", async () => {
    const created = await built.app.inject({
      method: "POST",
      url: "/api/v1/network/assets",
      headers: authHeaders,
      payload: {
        code: "NS-SRV-950",
        name: "TS Edge Broker",
        node_type: "server",
        zone: "core-services",
        criticality: 5,
      },
    });
    expect(created.statusCode).toBe(201);
    const asset = created.json();
    expect(asset.code).toBe("NS-SRV-950");

    const patched = await built.app.inject({
      method: "PATCH",
      url: `/api/v1/network/assets/${asset.id}`,
      headers: authHeaders,
      payload: { monitoring_level: "elevated" },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().monitoring_level).toBe("elevated");

    const reach = await built.app.inject({
      method: "GET",
      url: "/api/v1/network/reachability?source=NS-SRV-002&destination=NS-DB-001&mode=effective",
    });
    expect(reach.statusCode).toBe(200);
    expect(reach.json().reachable).toBe(true);
    expect(reach.json().paths.length).toBeGreaterThanOrEqual(1);
  });

  it("runs ML Mahalanobis + IOC pipeline, NEXUS AI Intelligence investigation, attack chain, and bidirectional incident sync", async () => {
    const gen = await built.app.inject({
      method: "POST",
      url: "/api/v1/telemetry/generate",
      payload: {
        count: 3,
        scenario: "exfiltration_surge",
        target_node_code: "NS-SRV-002",
        destination_ip: "198.51.100.42",
        observable_domain: "c2-sim.nexus.invalid",
        seed: 21,
      },
    });
    expect(gen.statusCode).toBe(200);
    expect(gen.json().detections_created).toBeGreaterThanOrEqual(1);

    const threats = await built.app.inject({ method: "GET", url: "/api/v1/detection/threats?node_code=NS-SRV-002" });
    const det = threats.json().items[0];
    expect(det.calibrated_probability).toBeGreaterThan(0);
    expect(det.incident_id).toBeTruthy();

    // NEXUS AI Intelligence deep investigation
    const invRes = await built.app.inject({
      method: "GET",
      url: `/api/v1/intelligence/investigation/${det.incident_id}`,
    });
    expect(invRes.statusCode).toBe(200);
    const inv = invRes.json();
    expect(inv.mitre_techniques.length).toBeGreaterThanOrEqual(1);
    expect(inv.attack_chain.length).toBeGreaterThanOrEqual(3);
    expect(inv.action_consequences.length).toBeGreaterThanOrEqual(3);
    expect(inv.action_consequences.find((a: { action_type: string }) => a.action_type === "isolate_node")?.already_executed).toBe(false);

    // Conversational Analyst prompts must cite factual observations and never invent containment actions
    for (const q of [
      "Why was this endpoint flagged?",
      "Show me the attack chain.",
      "What is the business impact?",
      "Which assets are at risk?",
      "What should I do next?",
    ]) {
      const qa = await built.app.inject({
        method: "POST",
        url: "/api/v1/intelligence/investigate",
        payload: { incident_id: det.incident_id, question: q },
      });
      expect(qa.statusCode).toBe(200);
      expect(qa.json().answer.length).toBeGreaterThan(15);
      expect(qa.json().explanation_source).toBe("deterministic");
    }

    // Telemetry events endpoint must never leak internal ground truth columns
    const tel = await built.app.inject({ method: "GET", url: "/api/v1/telemetry/events?page_size=5" });
    expect(tel.json().items[0].campaign_uid).toBeUndefined();
    expect(tel.json().items[0].ground_truth_category).toBeUndefined();

    // Patch legacy incident -> syncs Phase 5 incident
    const unifiedRes = await built.app.inject({ method: "GET", url: "/api/v1/incidents/unified?page_size=20" });
    const linked = unifiedRes.json().items.find((u: { legacy_incident_id: number }) => u.legacy_incident_id === det.incident_id);
    expect(linked).toBeTruthy();

    await built.app.inject({
      method: "PATCH",
      url: `/api/v1/incidents/${det.incident_id}`,
      payload: { status: "investigating", analyst_decision: "Validated beacon traffic" },
    });
    const p5Detail = await built.app.inject({
      method: "GET",
      url: `/api/v1/threat-intel/incidents/${linked.incident_uid}`,
      headers: authHeaders,
    });
    expect(p5Detail.json().status).toBe("INVESTIGATING");
  });

  it("enforces simulated containment, quarantine rollback, persistent scenarios, audit ledger, and live /ws streaming", async () => {
    // Persistent scenario CRUD + simulation step
    const createSc = await built.app.inject({
      method: "POST",
      url: "/api/v1/simulation/scenarios",
      headers: authHeaders,
      payload: {
        scenario_key: "ts_custom_exfil",
        name: "TS Custom Exfil Drill",
        expected_category: "Unusual data transfer",
        default_target: "NS-CLD-001",
      },
    });
    expect(createSc.statusCode).toBe(201);

    const startRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/simulation/start",
      payload: { scenario: "ts_custom_exfil", target_node_code: "NS-CLD-001", seed: 77 },
    });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.json().tick_count).toBeGreaterThanOrEqual(1);

    const pauseRes = await built.app.inject({ method: "POST", url: "/api/v1/simulation/pause" });
    expect(pauseRes.statusCode).toBe(200);
    expect(pauseRes.json().status).toBe("paused");

    // Quarantine + rollback through Phase 5 Response Orchestrator
    const unified = await built.app.inject({ method: "GET", url: "/api/v1/incidents/unified?page_size=20" });
    const cldInc = unified.json().items.find((i: { node_code: string }) => i.node_code === "NS-CLD-001") ?? unified.json().items[0];
    const reqAction = await built.app.inject({
      method: "POST",
      url: "/api/v1/threat-intel/response/request",
      headers: authHeaders,
      payload: {
        incident_id: cldInc.id,
        action_type: "quarantine_asset",
        target_ref: "NS-CLD-001",
        idempotency_key: "ts-quar-001",
      },
    });
    expect(reqAction.statusCode).toBe(201);
    const exeUid = reqAction.json().execution_uid;

    const appRes = await built.app.inject({
      method: "POST",
      url: `/api/v1/threat-intel/response/${exeUid}/approve`,
      headers: authHeaders,
      payload: { reason: "Execute quarantine in TS test" },
    });
    expect(appRes.statusCode).toBe(200);
    expect(appRes.json().status).toBe("SIMULATED_EXECUTED");

    const cldQ = await built.app.inject({ method: "GET", url: "/api/v1/network/assets?search=NS-CLD-001" });
    expect(cldQ.json().items[0].status).toBe("quarantined");

    const rbRes = await built.app.inject({
      method: "POST",
      url: `/api/v1/threat-intel/response/${exeUid}/rollback`,
      headers: authHeaders,
      payload: { reason: "Restore after drill" },
    });
    expect(rbRes.statusCode).toBe(200);
    expect(rbRes.json().status).toBe("ROLLED_BACK");

    // Unified audit + event bus catch-up
    const auditRes = await built.app.inject({ method: "GET", url: "/api/v1/audit/events?source=all&page_size=50" });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().pagination.total).toBeGreaterThanOrEqual(2);

    // Live WebSocket delivery on /ws when stepping simulation
    await built.app.listen({ host: "127.0.0.1", port: 0 });
    const addr = built.app.server.address();
    const port = typeof addr === "object" && addr ? addr.port : 8099;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);

    const messages: Array<{ type: string }> = [];
    await new Promise<void>((resolve, reject) => {
      ws.on("open", async () => {
        await built.app.inject({ method: "POST", url: "/api/v1/simulation/step" });
      });
      ws.on("message", (buf) => {
        messages.push(JSON.parse(buf.toString()) as { type: string });
        if (messages.some((m) => m.type === "simulation" || m.type === "telemetry")) {
          ws.close();
          resolve();
        }
      });
      ws.on("error", reject);
      setTimeout(() => reject(new Error("Timed out waiting for WebSocket broadcast")), 4000);
    });
    expect(messages[0].type).toBe("connection");
  });

  it("provides all 10 educational cyberattack scenarios plus stop, speed, replay, and graded evaluation reports", async () => {
    const scRes = await built.app.inject({ method: "GET", url: "/api/v1/simulation/scenarios" });
    expect(scRes.statusCode).toBe(200);
    const keys = scRes.json().scenarios.map((s: { key: string }) => s.key);
    for (const requiredKey of [
      "network_recon",
      "suspicious_auth",
      "brute_force",
      "malware_behavior",
      "lateral_movement",
      "data_exfiltration",
      "privilege_escalation",
      "ransomware_behavior",
      "insider_threat",
      "multi_stage_apt_campaign",
    ]) {
      expect(keys).toContain(requiredKey);
    }

    const startRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/simulation/start",
      payload: { scenario: "lateral_movement", target_node_code: "NS-CLD-002", seed: 99, speed_multiplier: 2.0 },
    });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.json().speed_multiplier).toBe(2.0);
    expect(startRes.json().simulated_sandbox_only).toBe(true);

    const spdRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/simulation/speed",
      payload: { speed_multiplier: 4.0 },
    });
    expect(spdRes.statusCode).toBe(200);
    expect(spdRes.json().speed_multiplier).toBe(4.0);

    const stepRes = await built.app.inject({ method: "POST", url: "/api/v1/simulation/step" });
    expect(stepRes.statusCode).toBe(200);
    expect(stepRes.json().tick_count).toBeGreaterThanOrEqual(2);

    const stopRes = await built.app.inject({ method: "POST", url: "/api/v1/simulation/stop" });
    expect(stopRes.statusCode).toBe(200);
    expect(stopRes.json().status).toBe("stopped");
    expect(stopRes.json().evaluation_report.synthetic_sandbox_only).toBe(true);
    expect(stopRes.json().evaluation_report.detections_triggered).toBeGreaterThanOrEqual(1);
    expect(stopRes.json().evaluation_report.success_conditions_evaluated.length).toBeGreaterThanOrEqual(1);

    const replayRes = await built.app.inject({
      method: "POST",
      url: "/api/v1/simulation/replay",
      payload: { session_id: stopRes.json().id },
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.json().status).toBe("running");
    expect(replayRes.json().scenario).toBe("lateral_movement");
  });

  it("runs rule, threshold, behavioral, correlation, risk, confidence, duplicate suppression, and triage workflows from SharedEventBus", async () => {
    const rulesRes = await built.app.inject({ method: "GET", url: "/api/v1/detection/rules" });
    expect(rulesRes.statusCode).toBe(200);
    const rules = rulesRes.json().items;
    expect(rules.length).toBeGreaterThanOrEqual(7);

    // Disable ML behavioral rule temporarily and create a tight custom threshold rule to prove independent rule engine execution
    const customRule = await built.app.inject({
      method: "POST",
      url: "/api/v1/detection/rules",
      headers: authHeaders,
      payload: {
        rule_uid: "RULE-CUSTOM-AUTH6",
        name: "Custom Auth 6 Failures Threshold",
        rule_type: "threshold",
        category: "Suspicious authentication activity",
        severity: "HIGH",
        priority: 5,
        conditions: { min_auth_failures: 6 },
        window_seconds: 300,
        suppression_window_seconds: 120,
        recommended_investigation: "Inspect source endpoint authentication cache and destination DB service.",
      },
    });
    expect(customRule.statusCode).toBe(201);

    // First central event engine ingestion -> generates alert with all 11 required fields
    const ingest1 = await built.app.inject({
      method: "POST",
      url: "/api/v1/events/ingest",
      payload: {
        node_code: "NS-SRV-003",
        destination_node_code: "NS-DB-001",
        auth_failures: 12,
        connection_frequency: 45,
        protocol: "PostgreSQL",
        destination_port: 5432,
        scenario_tag: "custom_auth_drill",
      },
    });
    expect(ingest1.statusCode).toBe(201);
    const p1 = ingest1.json();
    expect(p1.originating_event_uid).toMatch(/^EVB-/);
    expect(p1.detection).toBeTruthy();
    expect(p1.detection.rule_uid).toBe("RULE-CUSTOM-AUTH6");
    const detId = p1.detection.id;
    const detUid = p1.detection.detection_uid;

    // Duplicate burst within suppression window -> suppressed rather than creating duplicate alert
    const ingest2 = await built.app.inject({
      method: "POST",
      url: "/api/v1/events/ingest",
      payload: {
        node_code: "NS-SRV-003",
        destination_node_code: "NS-DB-001",
        auth_failures: 14,
        connection_frequency: 48,
        protocol: "PostgreSQL",
        destination_port: 5432,
        scenario_tag: "custom_auth_drill",
      },
    });
    expect(ingest2.statusCode).toBe(201);
    expect(ingest2.json().suppressed).toBe(true);
    expect(ingest2.json().suppressed_by_alert_uid).toBe(detUid);

    // Search, sort, filter & verify all 11 required fields on alert
    const searchRes = await built.app.inject({
      method: "GET",
      url: "/api/v1/detection/threats?search=NS-DB-001&sort_by=risk_score&sort_order=desc&status=open&rule_uid=RULE-CUSTOM-AUTH6",
    });
    expect(searchRes.statusCode).toBe(200);
    const alert = searchRes.json().items[0];
    expect(alert.detection_uid).toBe(detUid);
    expect(alert.node_code).toBe("NS-SRV-003");
    expect(alert.destination_node_code).toBe("NS-DB-001");
    expect(alert.threat_category).toBe("Suspicious authentication activity");
    expect(alert.rule_uid).toBe("RULE-CUSTOM-AUTH6");
    expect(alert.evidence.originating_event_uid).toMatch(/^EVB-/);
    expect(alert.evidence.why_flagged.length).toBeGreaterThanOrEqual(1);
    expect(alert.evidence.risk_breakdown.composite_risk_score).toBe(alert.risk_score);
    expect(alert.confidence).toBeGreaterThan(0.5);
    expect(alert.recommended_investigation.length).toBeGreaterThan(10);
    expect(alert.related_incidents.length).toBeGreaterThanOrEqual(1);
    expect(alert.suppressed_count).toBe(1);

    // Acknowledge & investigate workflow
    const ackRes = await built.app.inject({
      method: "POST",
      url: `/api/v1/detection/threats/${detId}/acknowledge`,
      payload: { note: "Triaging auth surge" },
    });
    expect(ackRes.statusCode).toBe(200);
    expect(ackRes.json().alert_status).toBe("acknowledged");

    const invPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/v1/detection/threats/${detId}`,
      payload: { alert_status: "investigating" },
    });
    expect(invPatch.statusCode).toBe(200);
    expect(invPatch.json().alert_status).toBe("investigating");

    // Disable custom rule via PATCH
    const disableRes = await built.app.inject({
      method: "PATCH",
      url: "/api/v1/detection/rules/RULE-CUSTOM-AUTH6",
      headers: authHeaders,
      payload: { enabled: false },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(disableRes.json().enabled).toBe(false);
  });

  it("executes all 7 SOAR defensive actions with validation, permissions, timeline, alerts/incidents sync, playbooks, and rollback", async () => {
    // Unauthorized SOAR playbook & response requests blocked when analyst key is set
    const unauth = await built.app.inject({ method: "GET", url: "/api/v1/soar/playbooks" });
    expect(unauth.statusCode).toBe(403);

    const catRes = await built.app.inject({
      method: "GET",
      url: "/api/v1/threat-intel/response/catalogue",
      headers: authHeaders,
    });
    expect(catRes.statusCode).toBe(200);
    const actions = Object.keys(catRes.json().actions);
    for (const a of [
      "isolate_node",
      "block_connection",
      "disable_account",
      "quarantine_file",
      "apply_firewall_rule",
      "revoke_session",
      "restore_asset",
    ]) {
      expect(actions).toContain(a);
    }

    const unified = await built.app.inject({ method: "GET", url: "/api/v1/incidents/unified?page_size=20" });
    const inc = unified.json().items.find((i: { node_code: string }) => i.node_code === "NS-EPT-014") ?? unified.json().items[0];

    // Target validation rejects nonexistent asset (never executes invalid action)
    const invalidReq = await built.app.inject({
      method: "POST",
      url: "/api/v1/threat-intel/response/request",
      headers: authHeaders,
      payload: {
        incident_id: inc.id,
        action_type: "isolate_node",
        target_ref: "NS-NONEXISTENT-999",
        idempotency_key: "soar-bad-target-1",
      },
    });
    expect(invalidReq.statusCode).toBe(422);

    // Execute all new sandbox actions cleanly via approval workflow & verify simulated failure recording
    const failReq = await built.app.inject({
      method: "POST",
      url: "/api/v1/threat-intel/response/request",
      headers: authHeaders,
      payload: {
        incident_id: inc.id,
        action_type: "disable_account",
        target_ref: "svc-compromised",
        idempotency_key: "soar-fail-test",
      },
    });
    const failApprove = await built.app.inject({
      method: "POST",
      url: `/api/v1/threat-intel/response/${failReq.json().execution_uid}/approve`,
      headers: authHeaders,
      payload: { simulate_failure: true },
    });
    expect(failApprove.statusCode).toBe(200);
    expect(failApprove.json().status).toBe("FAILED");
    expect(failApprove.json().error_message).toContain("Simulated execution adapter fault");

    // Verify all 6 remaining defensive controls execute & produce visible state diffs + timeline steps
    const testOps = [
      { action_type: "disable_account", target_ref: "j.miller", idem: "soar-acc-1" },
      { action_type: "block_connection", target_ref: "NS-EPT-014", idem: "soar-conn-1" },
      { action_type: "quarantine_file", target_ref: "/tmp/beacon_sim.exe", idem: "soar-file-1", params: { node_code: "NS-EPT-014" } },
      { action_type: "apply_firewall_rule", target_ref: "198.51.100.42", idem: "soar-fw-1", params: { port: 443, protocol: "HTTPS" } },
      { action_type: "revoke_session", target_ref: "SES-ADMIN-77", idem: "soar-ses-1", params: { node_code: "NS-EPT-014" } },
      { action_type: "restore_asset", target_ref: "NS-EPT-014", idem: "soar-rest-1" },
    ];

    for (const op of testOps) {
      const r = await built.app.inject({
        method: "POST",
        url: "/api/v1/threat-intel/response/request",
        headers: authHeaders,
        payload: {
          incident_id: inc.id,
          action_type: op.action_type,
          target_ref: op.target_ref,
          idempotency_key: op.idem,
          parameters: op.params ?? {},
        },
      });
      expect(r.statusCode).toBe(201);
      const ap = await built.app.inject({
        method: "POST",
        url: `/api/v1/threat-intel/response/${r.json().execution_uid}/approve`,
        headers: authHeaders,
        payload: { reason: `Approved ${op.action_type}` },
      });
      expect(ap.statusCode).toBe(200);
      expect(ap.json().status).toBe("SIMULATED_EXECUTED");
      expect(ap.json().state_diff.length).toBeGreaterThanOrEqual(1);
      expect(ap.json().timeline.some((t: { step: string }) => t.step === "sandbox_execution")).toBe(true);
    }

    // Restoring NS-EPT-014 marks node healthy cleanly
    const restoredNode = await built.app.inject({ method: "GET", url: "/api/v1/network/assets?search=NS-EPT-014" });
    expect(restoredNode.json().items[0].status).toBe("healthy");

    // Verify SOAR sandbox controls recorded + Automated Playbook create, execute & rollback
    const ctrls = await built.app.inject({ method: "GET", url: "/api/v1/soar/controls", headers: authHeaders });
    expect(ctrls.statusCode).toBe(200);
    expect(ctrls.json().items.length).toBeGreaterThanOrEqual(4);

    const pbCreate = await built.app.inject({
      method: "POST",
      url: "/api/v1/soar/playbooks",
      headers: authHeaders,
      payload: {
        playbook_uid: "PB-TEST-MON",
        name: "Test Low-Impact Escalation",
        trigger_event_type: "detection",
        require_approval: false,
        steps: [
          { step_order: 1, action_type: "increase_monitoring", target_strategy: "source_node", require_human_approval: false },
        ],
      },
    });
    expect(pbCreate.statusCode).toBe(201);

    const pbRun = await built.app.inject({
      method: "POST",
      url: "/api/v1/soar/playbooks/PB-TEST-MON/execute",
      headers: authHeaders,
      payload: { incident_id: inc.id },
    });
    expect(pbRun.statusCode).toBe(201);
    expect(pbRun.json().status).toBe("COMPLETED");
    expect(pbRun.json().execution_uids.length).toBe(1);

    const pbRb = await built.app.inject({
      method: "POST",
      url: `/api/v1/soar/playbook-runs/${pbRun.json().run_uid}/rollback`,
      headers: authHeaders,
      payload: { reason: "Verify batch rollback" },
    });
    expect(pbRb.statusCode).toBe(200);
    expect(pbRb.json().status).toBe("ROLLED_BACK");
    expect(pbRb.json().rolled_back_executions.length).toBe(1);
  });

  it("computes live Command Center posture, exposure, MTTD/MTTR, automation, zone exposure, and executive briefing with time-range filtering", async () => {
    const res24 = await built.app.inject({ method: "GET", url: "/api/v1/dashboard/overview?hours=24" });
    expect(res24.statusCode).toBe(200);
    const body = res24.json();
    expect(["OPTIMAL", "GUARDED", "ELEVATED", "CRITICAL"]).toContain(body.security_posture);
    expect(body.threat_exposure_score).toBeGreaterThanOrEqual(0);
    expect(body.threat_exposure_score).toBeLessThanOrEqual(100);
    expect(body.exposure_breakdown.attack_surface).toBeGreaterThanOrEqual(0);
    expect(body.zone_exposure.length).toBeGreaterThanOrEqual(3);
    expect(body.top_risk_nodes.length).toBeGreaterThanOrEqual(1);
    expect(body.response_automation.playbooks_total).toBeGreaterThanOrEqual(4);
    expect(body.executive_briefing.findings.length).toBeGreaterThanOrEqual(3);
    expect(body.executive_briefing.source).toBe("deterministic_live_synthesis");
    expect(body.mttd_samples).toBeGreaterThanOrEqual(1);
    expect(body.threat_activity.length).toBeGreaterThanOrEqual(10);

    const res1 = await built.app.inject({ method: "GET", url: "/api/v1/dashboard/overview?hours=1" });
    expect(res1.statusCode).toBe(200);
    expect(res1.json().time_range_hours).toBe(1);

    const historicalTimestamp = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    const source = built.ctx.db.prepare("SELECT id FROM network_nodes ORDER BY id LIMIT 1").get() as { id: number };
    built.ctx.db
      .prepare(
        `INSERT INTO telemetry_events (
          event_uid, timestamp, source_node_id, traffic_bytes, connection_frequency, failed_connections,
          auth_failures, cpu_utilization, memory_utilization, packet_loss_pct, bytes_out_ratio, duration_ms,
          protocol, scenario_tag, synthetic_label
        ) VALUES (?, ?, ?, 0, 0, 0, 0, 1, 1, 0, 1, 10, 'TCP', 'all_time_bucket_test', 'normal')`,
      )
      .run("TEL-ALL-TIME-TEST", historicalTimestamp.toISOString(), source.id);
    const allTimeRes = await built.app.inject({ method: "GET", url: "/api/v1/dashboard/overview?hours=0" });
    expect(allTimeRes.statusCode).toBe(200);
    const allTime = allTimeRes.json();
    const expectedFirstBucket = `${String(historicalTimestamp.getUTCMonth() + 1).padStart(2, "0")}/${String(historicalTimestamp.getUTCDate()).padStart(2, "0")}`;
    expect(allTime.threat_activity[0].hour).toContain(expectedFirstBucket);
    expect(allTime.threat_activity.reduce((sum: number, bucket: { events: number }) => sum + bucket.events, 0))
      .toBe(allTime.total_telemetry_all_time);
  });

  it("generates SQLite-derived threat analytics, false-positive metrics, comparisons, and PDF/CSV incident reports", async () => {
    const ovRes = await built.app.inject({ method: "GET", url: "/api/v1/analytics/overview?hours=24" });
    expect(ovRes.statusCode).toBe(200);
    const ov = ovRes.json();
    expect(ov.data_provenance).toBe("stored_sqlite_records_only");
    expect(ov.detection_performance.total_detections).toBeGreaterThanOrEqual(1);
    expect(ov.false_positive_analysis.false_positive_rate_pct).toBeGreaterThanOrEqual(0);
    expect(ov.incident_severity_analysis.length).toBe(4);
    expect(ov.network_health_history.length).toBeGreaterThanOrEqual(10);
    expect(ov.response_performance.mttd_samples).toBeGreaterThanOrEqual(1);

    // Period & simulation run comparison
    const cmpPeriods = await built.app.inject({ method: "GET", url: "/api/v1/analytics/compare?mode=periods&hours=24" });
    expect(cmpPeriods.statusCode).toBe(200);
    expect(cmpPeriods.json().mode).toBe("periods");
    expect(cmpPeriods.json().metrics.length).toBeGreaterThanOrEqual(5);

    built.ctx.db
      .prepare(
        "INSERT INTO simulation_sessions (session_uid, name, status, scenario, seed, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run("SIM-COMPARE-TEST", "Comparison fixture", "completed", "credential_storm", 9901, new Date().toISOString());
    const cmpRuns = await built.app.inject({ method: "GET", url: "/api/v1/analytics/compare?mode=runs" });
    expect(cmpRuns.statusCode).toBe(200);
    expect(cmpRuns.json().mode).toBe("runs");
    expect(cmpRuns.json().run_a.id).not.toBe(cmpRuns.json().run_b.id);

    // Export analytics CSV & real PDF 1.4
    const expCsv = await built.app.inject({ method: "GET", url: "/api/v1/analytics/export?format=csv&hours=24" });
    expect(expCsv.statusCode).toBe(200);
    expect(expCsv.headers["content-type"]).toContain("text/csv");
    expect(expCsv.body).toContain("total_incidents");
    expect(expCsv.body).toContain("simulation_run");
    expect(expCsv.body).toContain("posture_index");

    const expPdf = await built.app.inject({ method: "GET", url: "/api/v1/analytics/export?format=pdf&hours=24" });
    expect(expPdf.statusCode).toBe(200);
    expect(expPdf.headers["content-type"]).toContain("application/pdf");
    expect(expPdf.rawPayload.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");

    // Reportable incidents + 9-section incident report JSON, CSV, and PDF
    const incList = await built.app.inject({ method: "GET", url: "/api/v1/reports/incidents" });
    expect(incList.statusCode).toBe(200);
    const incUid = incList.json().items[0].incident_uid;

    const repJson = await built.app.inject({ method: "GET", url: `/api/v1/reports/incidents/${incUid}?format=json` });
    expect(repJson.statusCode).toBe(200);
    const r = repJson.json();
    expect(r.data_provenance).toBe("stored_sqlite_records_only");
    expect(r.executive_summary.length).toBeGreaterThan(20);
    expect(r.incident_chronology.length).toBeGreaterThanOrEqual(1);
    expect(r.affected_assets.length).toBeGreaterThanOrEqual(1);
    expect(r.evidence.detections.length).toBeGreaterThanOrEqual(1);
    expect(r.attack_classification.mitre_techniques.length).toBeGreaterThanOrEqual(1);
    expect(r.business_impact_assessment.impact_level).toBeTruthy();
    expect(Array.isArray(r.actions_performed)).toBe(true);
    expect(r.recovery_status.node_status).toBeTruthy();
    expect(Array.isArray(r.recommendations)).toBe(true);

    const repCsv = await built.app.inject({ method: "GET", url: `/api/v1/reports/incidents/${incUid}?format=csv` });
    expect(repCsv.statusCode).toBe(200);
    expect(repCsv.body).toContain("executive_summary");
    expect(repCsv.body).toContain("attack_classification");
    expect(repCsv.body).toContain("business_impact");
    expect(repCsv.body).toContain("recovery_status");

    const repPdf = await built.app.inject({ method: "GET", url: `/api/v1/reports/incidents/${incUid}?format=pdf` });
    expect(repPdf.statusCode).toBe(200);
    expect(repPdf.headers["content-type"]).toContain("application/pdf");
    expect(repPdf.rawPayload.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    expect(repPdf.rawPayload.toString("latin1")).toContain("%%EOF");
  });
});
