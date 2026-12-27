import { auditLog } from "../services/audit.js";
import { CAMPAIGN_DEFINITIONS, generateTelemetryBatch } from "../telemetry/generator.js";
import { AppHttpError } from "../types.js";
import { clamp, parseJsonSafe, roundTo, uid, utcNowIso } from "../utils/security.js";
import { BUILTIN_SCENARIOS, isKnownScenario } from "./scenarios.js";
export class SimulationEngine {
    timer = null;
    db;
    settings;
    eventBus;
    resetFn;
    constructor(db, settings, eventBus, resetFn) {
        this.db = db;
        this.settings = settings;
        this.eventBus = eventBus;
        this.resetFn = resetFn;
    }
    getCurrentSession() {
        let row = this.db
            .prepare("SELECT * FROM simulation_sessions ORDER BY id DESC LIMIT 1")
            .get();
        if (!row) {
            const now = utcNowIso();
            const sUid = uid("SIM");
            this.db
                .prepare(`INSERT INTO simulation_sessions
           (session_uid, name, status, scenario, target_node_code, seed, intensity, tick_seconds, speed_multiplier, created_at)
           VALUES (?, 'Default Simulation Session', 'idle', 'network_recon', 'NS-GW-001', 42, 1.6, ?, 1.0, ?)`)
                .run(sUid, this.settings.simulationTickSeconds, now);
            row = this.db.prepare("SELECT * FROM simulation_sessions ORDER BY id DESC LIMIT 1").get();
        }
        return row;
    }
    status() {
        const s = this.getCurrentSession();
        const activeIncidents = this.db
            .prepare("SELECT COUNT(*) as c FROM security_incidents WHERE status IN ('open', 'investigating', 'contained')")
            .get().c;
        const isolatedNodes = this.db
            .prepare("SELECT COUNT(*) as c FROM network_nodes WHERE status IN ('isolated', 'quarantined')")
            .get().c;
        const speedMultiplier = Number(s.speed_multiplier ?? 1.0);
        const baseTick = Number(s.tick_seconds ?? this.settings.simulationTickSeconds);
        return {
            id: Number(s.id),
            session_uid: String(s.session_uid),
            name: String(s.name),
            status: String(s.status),
            scenario: String(s.scenario),
            target_node_code: s.target_node_code ? String(s.target_node_code) : null,
            seed: Number(s.seed),
            started_at: s.started_at ? String(s.started_at) : null,
            paused_at: s.paused_at ? String(s.paused_at) : null,
            ended_at: s.ended_at ? String(s.ended_at) : null,
            events_processed: Number(s.events_processed),
            detections_created: Number(s.detections_created),
            incidents_created: Number(s.incidents_created),
            tick_count: Number(s.tick_count),
            intensity: Number(s.intensity ?? 1.6),
            speed_multiplier: speedMultiplier,
            effective_tick_seconds: roundTo(baseTick / Math.max(0.25, speedMultiplier), 3),
            campaign_uid: s.campaign_uid ? String(s.campaign_uid) : null,
            campaign_next_index: Number(s.campaign_next_index ?? 0),
            active_stage: s.active_stage ? String(s.active_stage) : null,
            tick_seconds: baseTick,
            active_incidents: activeIncidents,
            isolated_nodes: isolatedNodes,
            synthetic_environment: true,
            simulated_sandbox_only: true,
        };
    }
    runTick() {
        const cur = this.getCurrentSession();
        const tick = Number(cur.tick_count) + 1;
        const scenario = String(cur.scenario);
        const seed = Number(cur.seed) + tick;
        const intensity = Number(cur.intensity ?? 1.6);
        const scRow = this.db
            .prepare("SELECT * FROM simulation_scenarios WHERE scenario_key = ?")
            .get(scenario);
        const obs = scRow
            ? parseJsonSafe(scRow.ioc_observables_json, {})
            : BUILTIN_SCENARIOS[scenario]?.ioc_observables ?? {};
        const scStages = scRow
            ? parseJsonSafe(scRow.stages_json, [])
            : BUILTIN_SCENARIOS[scenario]?.stages ?? [];
        let effectiveScenario = scenario;
        let stageId = null;
        let stageTarget = cur.target_node_code ? String(cur.target_node_code) : undefined;
        let stageSeverity = "HIGH";
        if (scStages.length > 0) {
            const stage = scStages[(tick - 1) % scStages.length];
            effectiveScenario = stage.vector ?? effectiveScenario;
            stageId = stage.stage_id ?? null;
            if (stage.target_code && tick > 1) {
                // Progress across timeline targets on multi-stage drills
                stageTarget = stage.target_code;
            }
            stageSeverity = stage.severity ?? "HIGH";
        }
        else if (CAMPAIGN_DEFINITIONS[scenario]) {
            const stages = CAMPAIGN_DEFINITIONS[scenario].stages;
            const st = stages[(tick - 1) % stages.length];
            effectiveScenario = st.vector;
            stageId = st.stage_id;
            stageSeverity = st.severity;
        }
        // Background normal telemetry baseline tick
        generateTelemetryBatch(this.db, {
            count: 2,
            scenario: "normal",
            seed: seed + 1000,
            sessionId: Number(cur.id),
            eventBus: this.eventBus,
        });
        // Synthetic attack step tick propagating cleanly through ML, Detection & Incident pipelines
        const batch = generateTelemetryBatch(this.db, {
            count: 1,
            scenario: effectiveScenario,
            targetNodeCode: stageTarget,
            seed,
            intensity,
            sessionId: Number(cur.id),
            destinationIp: obs.destination_ip,
            observableDomain: obs.domain,
            eventBus: this.eventBus,
        });
        this.db.prepare("UPDATE simulation_sessions SET tick_count = ?, active_stage = ? WHERE id = ?").run(tick, stageId, cur.id);
        const emittedEvent = batch.events[0];
        const attackNodes = [];
        if (cur.target_node_code)
            attackNodes.push(String(cur.target_node_code));
        if (stageTarget && !attackNodes.includes(stageTarget))
            attackNodes.push(stageTarget);
        if (emittedEvent?.node_code && !attackNodes.includes(emittedEvent.node_code))
            attackNodes.push(emittedEvent.node_code);
        if (emittedEvent?.destination_code && !attackNodes.includes(emittedEvent.destination_code))
            attackNodes.push(emittedEvent.destination_code);
        const statusObj = this.status();
        this.eventBus.publish({
            event_type: "simulation",
            channel: "simulation",
            source_module: "simulation_engine",
            entity_type: "simulation_session",
            entity_id: statusObj.session_uid,
            severity: stageSeverity,
            simulation_session_id: statusObj.id,
            payload: {
                ...statusObj,
                attack_path: attackNodes.length >= 2 ? attackNodes : undefined,
            },
        }, this.db);
    }
    startLoop(speedMultiplier = 1.0) {
        this.stopLoop();
        const effectiveMs = Math.max(60, Math.round((this.settings.simulationTickSeconds * 1000) / clamp(speedMultiplier, 0.25, 10)));
        this.timer = setInterval(() => {
            try {
                this.runTick();
            }
            catch {
                // Keep interval resilient
            }
        }, effectiveMs);
    }
    stopLoop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
    start(opts) {
        const scenario = (opts.scenario ?? "network_recon").trim();
        if (!isKnownScenario(this.db, scenario)) {
            throw new AppHttpError(422, `Unsupported scenario: '${scenario}'`);
        }
        if (opts.targetNodeCode) {
            const node = this.db.prepare("SELECT id FROM network_nodes WHERE code = ?").get(opts.targetNodeCode);
            if (!node)
                throw new AppHttpError(404, `Unknown target_node_code '${opts.targetNodeCode}'`);
        }
        this.stopLoop();
        const now = utcNowIso();
        this.db
            .prepare("UPDATE simulation_sessions SET status = 'completed', ended_at = ? WHERE status IN ('running', 'paused')")
            .run(now);
        const scRow = this.db
            .prepare("SELECT * FROM simulation_scenarios WHERE scenario_key = ?")
            .get(scenario);
        const targetCode = opts.targetNodeCode ??
            (scRow?.default_target ? String(scRow.default_target) : BUILTIN_SCENARIOS[scenario]?.default_target ?? "NS-SRV-003");
        const intensity = opts.intensity ?? (scRow ? Number(scRow.intensity) : 1.6);
        const speedMultiplier = clamp(opts.speedMultiplier ?? 1.0, 0.25, 10.0);
        const seed = opts.seed ?? 42;
        const sUid = uid("SIM");
        const cmpUid = scRow?.scenario_type === "multi_stage_campaign" || CAMPAIGN_DEFINITIONS[scenario] ? uid("CMP") : null;
        // Apply initial environment baseline posture if defined (e.g. elevated initial monitoring)
        const initState = scRow
            ? parseJsonSafe(scRow.initial_state_json, {})
            : {};
        if (initState.monitoring_mode === "elevated" && targetCode) {
            this.db.prepare("UPDATE network_nodes SET monitoring_level = 'elevated' WHERE code = ?").run(targetCode);
        }
        this.db
            .prepare(`INSERT INTO simulation_sessions
         (session_uid, name, status, scenario, target_node_code, seed, intensity, tick_seconds, speed_multiplier, campaign_uid, started_at, created_at)
         VALUES (?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(sUid, `Sandbox Exercise: ${scenario}`, scenario, targetCode, seed, intensity, this.settings.simulationTickSeconds, speedMultiplier, cmpUid, now, now);
        auditLog(this.db, {
            actor: "soc-operator",
            action: "simulation.start",
            targetType: "simulation_session",
            targetId: sUid,
            details: { scenario, target_node_code: targetCode, seed, intensity, speed_multiplier: speedMultiplier, simulated_sandbox: true },
        });
        this.runTick();
        this.startLoop(speedMultiplier);
        return this.status();
    }
    pause() {
        this.stopLoop();
        const cur = this.getCurrentSession();
        const now = utcNowIso();
        this.db.prepare("UPDATE simulation_sessions SET status = 'paused', paused_at = ? WHERE id = ?").run(now, cur.id);
        const st = this.status();
        this.eventBus.publish({
            event_type: "simulation",
            channel: "simulation",
            source_module: "simulation_engine",
            entity_type: "simulation_session",
            entity_id: st.session_uid,
            payload: st,
        }, this.db);
        return st;
    }
    resume() {
        const cur = this.getCurrentSession();
        this.db.prepare("UPDATE simulation_sessions SET status = 'running', paused_at = NULL WHERE id = ?").run(cur.id);
        const speedMultiplier = Number(cur.speed_multiplier ?? 1.0);
        this.startLoop(speedMultiplier);
        const st = this.status();
        this.eventBus.publish({
            event_type: "simulation",
            channel: "simulation",
            source_module: "simulation_engine",
            entity_type: "simulation_session",
            entity_id: st.session_uid,
            payload: st,
        }, this.db);
        return st;
    }
    stop() {
        this.stopLoop();
        const cur = this.getCurrentSession();
        const now = utcNowIso();
        this.db
            .prepare("UPDATE simulation_sessions SET status = 'stopped', ended_at = ? WHERE id = ?")
            .run(now, cur.id);
        const report = this.buildEvaluationReport(Number(cur.id));
        this.db
            .prepare("UPDATE simulation_sessions SET evaluation_report_json = ? WHERE id = ?")
            .run(JSON.stringify(report), cur.id);
        auditLog(this.db, {
            actor: "soc-operator",
            action: "simulation.stop",
            targetType: "simulation_session",
            targetId: String(cur.session_uid),
            details: { outcome: report.outcome, defense_score: report.defense_score },
        });
        const st = this.status();
        this.eventBus.publish({
            event_type: "simulation",
            channel: "simulation",
            source_module: "simulation_engine",
            entity_type: "simulation_session",
            entity_id: st.session_uid,
            payload: { ...st, action: "stopped", defense_score: report.defense_score },
        }, this.db);
        return { ...st, evaluation_report: report };
    }
    setSpeed(speedMultiplier) {
        const speed = clamp(Number(speedMultiplier) || 1.0, 0.25, 10.0);
        const cur = this.getCurrentSession();
        this.db.prepare("UPDATE simulation_sessions SET speed_multiplier = ? WHERE id = ?").run(speed, cur.id);
        if (cur.status === "running") {
            this.startLoop(speed);
        }
        const st = this.status();
        this.eventBus.publish({
            event_type: "simulation",
            channel: "simulation",
            source_module: "simulation_engine",
            entity_type: "simulation_session",
            entity_id: st.session_uid,
            payload: { ...st, action: "speed_changed" },
        }, this.db);
        return st;
    }
    replay(opts) {
        const sourceSession = opts?.sessionId
            ? this.db.prepare("SELECT * FROM simulation_sessions WHERE id = ?").get(opts.sessionId)
            : this.getCurrentSession();
        if (!sourceSession) {
            throw new AppHttpError(404, `Simulation session id=${opts?.sessionId} not found`);
        }
        return this.start({
            scenario: String(sourceSession.scenario),
            targetNodeCode: sourceSession.target_node_code ? String(sourceSession.target_node_code) : null,
            seed: opts?.seed ?? Number(sourceSession.seed),
            intensity: Number(sourceSession.intensity ?? 1.6),
            speedMultiplier: Number(sourceSession.speed_multiplier ?? 1.0),
        });
    }
    step() {
        this.runTick();
        return this.status();
    }
    reset(seed = 42) {
        this.stopLoop();
        this.resetFn(this.db, seed);
        this.eventBus.clear();
        const st = this.status();
        this.eventBus.publish({
            event_type: "simulation",
            channel: "simulation",
            source_module: "simulation_engine",
            entity_type: "simulation_session",
            entity_id: st.session_uid,
            payload: { ...st, action: "reset" },
        }, this.db);
        return st;
    }
    buildEvaluationReport(sessionId) {
        const session = sessionId
            ? this.db.prepare("SELECT * FROM simulation_sessions WHERE id = ?").get(sessionId)
            : this.getCurrentSession();
        if (!session)
            throw new AppHttpError(404, "Simulation session not found");
        const sid = Number(session.id);
        const scKey = String(session.scenario);
        const scRow = this.db
            .prepare("SELECT * FROM simulation_scenarios WHERE scenario_key = ?")
            .get(scKey);
        const scName = scRow ? String(scRow.name) : scKey;
        const difficulty = scRow ? String(scRow.difficulty_level ?? "intermediate") : "intermediate";
        const stages = scRow
            ? parseJsonSafe(scRow.stages_json, [])
            : [];
        const affectedCodes = scRow
            ? parseJsonSafe(scRow.affected_assets_json, [])
            : session.target_node_code ? [String(session.target_node_code)] : [];
        const successCriteria = scRow
            ? parseJsonSafe(scRow.success_criteria_json, [])
            : ["Detect anomalous activity in synthetic telemetry"];
        const failureCriteria = scRow
            ? parseJsonSafe(scRow.failure_criteria_json, [])
            : ["Allow critical threats to proceed past tick 4 without mitigation"];
        const events = this.db
            .prepare(`SELECT t.event_uid, t.timestamp, n.code AS node_code, t.scenario_tag, t.policy_status, t.synthetic_label,
                d.detection_uid, d.severity, d.anomaly_score
         FROM telemetry_events t
         JOIN network_nodes n ON t.source_node_id = n.id
         LEFT JOIN threat_detections d ON d.telemetry_event_id = t.id
         WHERE t.simulation_session_id = ?
         ORDER BY t.timestamp ASC, t.id ASC LIMIT 120`)
            .all(sid);
        const incidents = this.db
            .prepare("SELECT id, incident_uid, severity, status, risk_score, node_id FROM security_incidents WHERE simulation_session_id = ?")
            .all(sid);
        const affectedNodes = affectedCodes.length > 0
            ? this.db
                .prepare(`SELECT id, code, status, risk_score FROM network_nodes WHERE code IN (${affectedCodes.map(() => "?").join(",")})`)
                .all(...affectedCodes)
            : [];
        const attackEvents = events.filter((e) => e.synthetic_label !== "normal");
        const detectedAttackEvents = attackEvents.filter((e) => Boolean(e.detection_uid));
        const detectionsTotal = events.filter((e) => Boolean(e.detection_uid)).length;
        const containedIncidents = incidents.filter((i) => i.status === "contained" || i.status === "recovered" || i.status === "dismissed").length;
        const containedAssets = affectedNodes.filter((n) => n.status === "isolated" || n.status === "quarantined").length;
        const detectionRate = attackEvents.length > 0 ? roundTo((detectedAttackEvents.length / attackEvents.length) * 100, 1) : 100.0;
        const containmentCoverage = incidents.length > 0
            ? roundTo((containedIncidents / incidents.length) * 100, 1)
            : containedAssets > 0
                ? 100.0
                : 0.0;
        const meanRisk = incidents.length > 0
            ? roundTo(incidents.reduce((s, i) => s + i.risk_score, 0) / incidents.length, 1)
            : affectedNodes.length > 0
                ? roundTo(affectedNodes.reduce((s, n) => s + n.risk_score, 0) / affectedNodes.length, 1)
                : 0.0;
        const ticks = Number(session.tick_count);
        const hasDetection = detectionsTotal > 0;
        const hasContainment = containedIncidents > 0 || containedAssets > 0;
        const successEvaluated = successCriteria.map((criterion, idx) => {
            const met = idx === 0 ? hasDetection : hasContainment;
            return {
                criterion,
                met,
                detail: met
                    ? "Satisfied by observed ML detections / analyst containment actions."
                    : "Not yet satisfied in recorded session telemetry or containment actions.",
            };
        });
        const failureEvaluated = failureCriteria.map((criterion) => {
            const triggered = ticks >= 3 && !hasContainment && incidents.some((i) => i.status === "open");
            return {
                criterion,
                triggered,
                detail: triggered
                    ? `Unmitigated open incident detected at tick ${ticks}.`
                    : "Condition not triggered.",
            };
        });
        let defenseScore = Math.round(detectionRate * 0.45 + containmentCoverage * 0.55);
        if (ticks === 0 && attackEvents.length === 0)
            defenseScore = 0;
        const outcome = ticks === 0 && attackEvents.length === 0
            ? "IN_PROGRESS"
            : defenseScore >= 75
                ? "PASSED"
                : defenseScore >= 40
                    ? "PARTIAL"
                    : "FAILED";
        return {
            session_id: sid,
            session_uid: String(session.session_uid),
            scenario: scKey,
            scenario_name: scName,
            difficulty_level: difficulty,
            status: String(session.status),
            outcome,
            defense_score: defenseScore,
            ticks_executed: ticks,
            total_stages: stages.length || 1,
            events_generated: events.length,
            attack_events_generated: attackEvents.length,
            detections_triggered: detectionsTotal,
            incidents_opened: incidents.length,
            incidents_contained: containedIncidents,
            assets_contained: containedAssets,
            detection_rate_pct: detectionRate,
            containment_coverage_pct: containmentCoverage,
            mean_risk_score: meanRisk,
            success_conditions_evaluated: successEvaluated,
            failure_conditions_triggered: failureEvaluated,
            timeline_execution: events.slice(-25).map((e) => ({
                event_uid: String(e.event_uid),
                timestamp: String(e.timestamp),
                node_code: String(e.node_code),
                scenario_tag: String(e.scenario_tag),
                policy_status: e.policy_status ? String(e.policy_status) : null,
                detected: Boolean(e.detection_uid),
                detection_uid: e.detection_uid ? String(e.detection_uid) : null,
                severity: e.severity ? String(e.severity) : "LOW",
            })),
            recommendations_summary: hasContainment
                ? ["Containment recorded cleanly in Digital Twin; verify asset recovery stability before concluding exercise."]
                : hasDetection
                    ? ["Threats flagged by ML pipeline; review incident details in Incident Command or approve simulated containment."]
                    : ["Step or run additional ticks to emit scenario stage telemetry and verify ML detection opportunities."],
            generated_at: utcNowIso(),
            synthetic_sandbox_only: true,
            synthetic_disclaimer: "EDUCATIONAL SANDBOX REPORT: All simulated attacks, affected synthetic assets, and containment evaluations occurred strictly within isolated simulation infrastructure and are never real-world security incidents.",
        };
    }
    listRuns(limit = 20) {
        const rows = this.db
            .prepare("SELECT * FROM simulation_sessions ORDER BY id DESC LIMIT ?")
            .all(Math.max(1, Math.min(limit, 50)));
        return rows.map((r) => {
            const report = r.evaluation_report_json
                ? parseJsonSafe(r.evaluation_report_json, {})
                : null;
            return {
                id: Number(r.id),
                session_uid: String(r.session_uid),
                name: String(r.name),
                status: String(r.status),
                scenario: String(r.scenario),
                target_node_code: r.target_node_code ? String(r.target_node_code) : null,
                seed: Number(r.seed),
                intensity: Number(r.intensity ?? 1.6),
                speed_multiplier: Number(r.speed_multiplier ?? 1.0),
                tick_count: Number(r.tick_count),
                events_processed: Number(r.events_processed),
                detections_created: Number(r.detections_created),
                incidents_created: Number(r.incidents_created),
                campaign_uid: r.campaign_uid ? String(r.campaign_uid) : null,
                active_stage: r.active_stage ? String(r.active_stage) : null,
                outcome: report?.outcome ?? null,
                defense_score: report?.defense_score ?? null,
                started_at: r.started_at ? String(r.started_at) : null,
                ended_at: r.ended_at ? String(r.ended_at) : null,
                synthetic_sandbox_only: true,
            };
        });
    }
}
