import { AppHttpError } from "../types.js";
import { parseJsonSafe, roundTo, utcNowIso } from "../utils/security.js";
import { buildBlastRadius, deriveMitreTechniques } from "./investigation.js";
import { computeMttdMttr } from "./dashboardAndAnalytics.js";
function csvCell(value) {
    if (value === null || value === undefined)
        return "";
    const str = typeof value === "object" ? JSON.stringify(value) : String(value);
    if (/[",\r\n]/.test(str)) {
        return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
}
export function toCsv(headers, rows) {
    const lines = [headers.map(csvCell).join(",")];
    for (const row of rows) {
        lines.push(row.map(csvCell).join(","));
    }
    return `${lines.join("\r\n")}\r\n`;
}
function pdfEscape(raw) {
    // Strip non-printable ASCII cleanly for standard Helvetica Type1 encoding
    const ascii = raw
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2013\u2014]/g, "-")
        .replace(/[^\x20-\x7E]/g, " ");
    return ascii.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}
function wrapText(text, maxChars = 90) {
    const words = text.replace(/\s+/g, " ").trim().split(" ");
    if (words.length === 0 || (words.length === 1 && words[0] === ""))
        return [""];
    const lines = [];
    let current = "";
    for (const w of words) {
        if (!current) {
            current = w;
        }
        else if (current.length + 1 + w.length <= maxChars) {
            current += ` ${w}`;
        }
        else {
            lines.push(current);
            current = w;
        }
    }
    if (current)
        lines.push(current);
    return lines;
}
/**
 * Pure TypeScript PDF 1.4 generator with proper xref byte offsets, multi-page layout,
 * Helvetica / Helvetica-Bold fonts, and zero external native dependencies.
 */
export function buildPdfDocument(opts) {
    const pageWidth = 612;
    const pageHeight = 792;
    const marginX = 48;
    const bottomLimit = 52;
    const pagesOps = [];
    let curOps = [];
    let y = pageHeight - 48;
    const newPage = (isFirst) => {
        curOps = [];
        pagesOps.push(curOps);
        if (isFirst) {
            // Dark enterprise header bar
            curOps.push("0.04 0.06 0.11 rg");
            curOps.push(`0 ${pageHeight - 92} ${pageWidth} 92 re f`);
            curOps.push("0.22 0.74 0.97 rg");
            curOps.push(`0 ${pageHeight - 94} ${pageWidth} 2 re f`);
            curOps.push("1 1 1 rg");
            curOps.push(`BT /F2 16 Tf ${marginX} ${pageHeight - 44} Td (${pdfEscape(opts.title)}) Tj ET`);
            curOps.push("0.72 0.80 0.90 rg");
            curOps.push(`BT /F1 9 Tf ${marginX} ${pageHeight - 62} Td (${pdfEscape(opts.subtitle)}) Tj ET`);
            curOps.push("0.48 0.58 0.70 rg");
            curOps.push(`BT /F1 7.5 Tf ${marginX} ${pageHeight - 78} Td (${pdfEscape(opts.meta.join("  |  "))}) Tj ET`);
            y = pageHeight - 120;
        }
        else {
            curOps.push("0.48 0.58 0.70 rg");
            curOps.push(`BT /F1 8 Tf ${marginX} ${pageHeight - 36} Td (${pdfEscape(opts.title)} (cont.)) Tj ET`);
            curOps.push("0.82 0.86 0.90 RG 0.5 w");
            curOps.push(`${marginX} ${pageHeight - 42} m ${pageWidth - marginX} ${pageHeight - 42} l S`);
            y = pageHeight - 64;
        }
    };
    const ensureSpace = (needed) => {
        if (y - needed < bottomLimit) {
            newPage(false);
        }
    };
    newPage(true);
    for (const sec of opts.sections) {
        ensureSpace(34);
        curOps.push("0.08 0.13 0.22 rg");
        curOps.push(`BT /F2 10.5 Tf ${marginX} ${y} Td (${pdfEscape(sec.heading.toUpperCase())}) Tj ET`);
        y -= 5;
        curOps.push("0.22 0.74 0.97 RG 0.8 w");
        curOps.push(`${marginX} ${y} m ${pageWidth - marginX} ${y} l S`);
        y -= 13;
        curOps.push("0.12 0.16 0.23 rg");
        for (const rawLine of sec.lines) {
            const wrapped = wrapText(rawLine, 94);
            for (const wl of wrapped) {
                ensureSpace(14);
                curOps.push(`BT /F1 8.8 Tf ${marginX} ${y} Td (${pdfEscape(wl)}) Tj ET`);
                y -= 12.2;
            }
        }
        y -= 10;
    }
    // Footer page numbering
    pagesOps.forEach((ops, idx) => {
        ops.push("0.45 0.52 0.62 rg");
        const foot = `NEXUS SENTINEL Synthetic Sandbox Report  -  Page ${idx + 1} of ${pagesOps.length}  -  Derived strictly from stored SQLite records`;
        ops.push(`BT /F1 7 Tf ${marginX} 26 Td (${pdfEscape(foot)}) Tj ET`);
    });
    // Assemble PDF objects with exact byte offsets
    const objects = [];
    const catalogId = 1;
    const pagesId = 2;
    const fontRegularId = 3;
    const fontBoldId = 4;
    const pageIds = [];
    const streamIds = [];
    let nextId = 5;
    for (let i = 0; i < pagesOps.length; i += 1) {
        pageIds.push(nextId++);
        streamIds.push(nextId++);
    }
    objects[catalogId] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
    objects[fontRegularId] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`;
    objects[fontBoldId] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>`;
    for (let i = 0; i < pagesOps.length; i += 1) {
        const stream = pagesOps[i].join("\n");
        objects[pageIds[i]] =
            `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
                `/Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> ` +
                `/Contents ${streamIds[i]} 0 R >>`;
        objects[streamIds[i]] = `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`;
    }
    const parts = ["%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"];
    const offsets = [0];
    let bytePos = Buffer.byteLength(parts[0], "latin1");
    for (let id = 1; id < objects.length; id += 1) {
        offsets[id] = bytePos;
        const objStr = `${id} 0 obj\n${objects[id]}\nendobj\n`;
        parts.push(objStr);
        bytePos += Buffer.byteLength(objStr, "latin1");
    }
    const xrefOffset = bytePos;
    parts.push(`xref\n0 ${objects.length}\n`);
    parts.push("0000000000 65535 f \n");
    for (let id = 1; id < objects.length; id += 1) {
        parts.push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
    }
    parts.push(`trailer\n<< /Size ${objects.length} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
    return Buffer.from(parts.join(""), "latin1");
}
export function listReportableIncidents(db) {
    const rows = db
        .prepare(`SELECT i.id, i.incident_uid, i.p5_incident_uid, i.title, i.severity, i.status, i.risk_score,
              i.created_at, i.updated_at, i.closed_at, n.code AS node_code, n.name AS node_name,
              (SELECT COUNT(*) FROM threat_detections d WHERE d.incident_id = i.id) AS alerts_count,
              (SELECT COUNT(*) FROM response_actions r WHERE r.incident_id = i.id) AS legacy_actions_count
       FROM security_incidents i
       JOIN network_nodes n ON i.node_id = n.id
       ORDER BY i.created_at DESC, i.id DESC LIMIT 100`)
        .all();
    return rows.map((r) => ({
        id: Number(r.id),
        incident_uid: String(r.incident_uid),
        p5_incident_uid: r.p5_incident_uid ? String(r.p5_incident_uid) : null,
        title: String(r.title),
        severity: String(r.severity),
        status: String(r.status),
        risk_score: Number(r.risk_score),
        node_code: String(r.node_code),
        node_name: String(r.node_name),
        alerts_count: Number(r.alerts_count ?? 0),
        actions_count: Number(r.legacy_actions_count ?? 0),
        created_at: String(r.created_at),
        closed_at: r.closed_at ? String(r.closed_at) : null,
    }));
}
export function buildIncidentReport(db, idOrUid) {
    const isLegacyUid = idOrUid.startsWith("INC-");
    const isP5Uid = idOrUid.startsWith("P5-INC-");
    const inc = db
        .prepare(`SELECT i.*, n.code AS node_code, n.name AS node_name, n.node_type, n.zone, n.criticality,
              n.exposure, n.synthetic_ip, n.status AS node_status, n.risk_score AS node_risk, n.monitoring_level
       FROM security_incidents i
       JOIN network_nodes n ON i.node_id = n.id
       WHERE ${isLegacyUid ? "i.incident_uid = ?" : isP5Uid ? "i.p5_incident_uid = ?" : "i.id = ?"}`)
        .get(isLegacyUid || isP5Uid ? idOrUid : Number(idOrUid));
    if (!inc)
        throw new AppHttpError(404, `Incident not found for report: ${idOrUid}`);
    const incId = Number(inc.id);
    const p5Inc = inc.p5_incident_uid
        ? db.prepare("SELECT * FROM phase5_incidents WHERE incident_uid = ?").get(String(inc.p5_incident_uid))
        : undefined;
    const detections = db
        .prepare(`SELECT d.*, n.code AS src_code, dn.code AS dst_code, dn.name AS dst_name, dn.zone AS dst_zone, dn.status AS dst_status,
              dn.criticality AS dst_crit, dn.exposure AS dst_exposure, dn.synthetic_ip AS dst_ip,
              dn.risk_score AS dst_risk, dn.node_type AS dst_type, dn.monitoring_level AS dst_monitoring_level,
              t.event_uid AS tel_uid, t.timestamp AS tel_ts, t.protocol AS tel_proto, t.destination_port AS tel_port,
              t.synthetic_label, t.scenario_tag, t.auth_failures, t.connection_frequency, t.bytes_out_ratio, t.cpu_utilization
       FROM threat_detections d
       JOIN network_nodes n ON d.node_id = n.id
       LEFT JOIN network_nodes dn ON d.destination_node_id = dn.id
       LEFT JOIN telemetry_events t ON d.telemetry_event_id = t.id
       WHERE d.incident_id = ? OR d.id = ?
       ORDER BY d.detected_at ASC`)
        .all(incId, Number(inc.detection_id ?? -1));
    const iocCorrelations = db
        .prepare(`SELECT c.*, ind.indicator_uid, ind.ioc_type, ind.severity AS ioc_severity
       FROM threat_correlations c
       LEFT JOIN threat_indicators ind ON c.indicator_id = ind.id
       WHERE c.node_id = ? AND c.match_type != 'no_match'
       ORDER BY c.created_at ASC LIMIT 25`)
        .all(Number(inc.node_id));
    const legActions = db
        .prepare("SELECT * FROM response_actions WHERE incident_id = ? ORDER BY requested_at ASC")
        .all(incId);
    const p5Execs = p5Inc
        ? db
            .prepare("SELECT * FROM phase5_response_executions WHERE incident_id = ? ORDER BY requested_at ASC")
            .all(Number(p5Inc.id))
        : [];
    const recsRaw = db
        .prepare("SELECT * FROM ai_recommendations WHERE incident_id = ? ORDER BY priority ASC, id ASC")
        .all(incId);
    const connStats = db
        .prepare(`SELECT COALESCE(SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END), 0) AS active_links,
              COALESCE(SUM(CASE WHEN enforcement_state = 'blocked' THEN 1 ELSE 0 END), 0) AS blocked_links,
              COALESCE(SUM(CASE WHEN policy_status = 'prohibited' THEN 1 ELSE 0 END), 0) AS prohibited_links
       FROM network_connections WHERE source_id = ? OR target_id = ?`)
        .get(Number(inc.node_id), Number(inc.node_id));
    // Affected assets: primary + unique destination nodes linked to detections
    const assetsMap = new Map();
    assetsMap.set(String(inc.node_code), {
        role: "primary_source",
        code: String(inc.node_code),
        name: String(inc.node_name),
        node_type: String(inc.node_type),
        zone: String(inc.zone),
        criticality: Number(inc.criticality),
        exposure: Number(inc.exposure),
        synthetic_ip: String(inc.synthetic_ip),
        current_status: String(inc.node_status),
        risk_score: Number(inc.node_risk),
        monitoring_level: String(inc.monitoring_level ?? "standard"),
    });
    for (const d of detections) {
        if (d.dst_code && !assetsMap.has(String(d.dst_code))) {
            assetsMap.set(String(d.dst_code), {
                role: "destination_target",
                code: String(d.dst_code),
                name: String(d.dst_name ?? d.dst_code),
                node_type: String(d.dst_type ?? "unknown"),
                zone: String(d.dst_zone ?? "unknown"),
                criticality: Number(d.dst_crit),
                exposure: Number(d.dst_exposure),
                synthetic_ip: String(d.dst_ip ?? ""),
                current_status: String(d.dst_status ?? "healthy"),
                risk_score: Number(d.dst_risk ?? 0),
                monitoring_level: String(d.dst_monitoring_level),
            });
        }
    }
    // Unified chronological timeline built strictly from stored events/records
    const chronology = [];
    for (const d of detections) {
        if (d.tel_ts) {
            chronology.push({
                timestamp: String(d.tel_ts),
                source: "telemetry_event",
                event: String(d.tel_uid ?? "telemetry"),
                actor: "telemetry_pipeline",
                detail: `Observed ${d.scenario_tag ?? "telemetry"} on ${d.src_code}${d.dst_code ? ` -> ${d.dst_code}` : ""} (${d.tel_proto ?? "TCP"}:${d.tel_port ?? ""})`,
            });
        }
        chronology.push({
            timestamp: String(d.detected_at),
            source: "threat_detection",
            event: String(d.detection_uid),
            actor: String(d.rule_name ?? d.model_name),
            detail: `${d.severity} alert: ${d.threat_category} (risk ${d.risk_score ?? 50}/100, conf ${Math.round(Number(d.confidence) * 100)}%, suppressed +${d.suppressed_count ?? 0})`,
        });
    }
    for (const entry of parseJsonSafe(inc.timeline_json, [])) {
        chronology.push({
            timestamp: String(entry.timestamp ?? inc.created_at),
            source: "incident_timeline",
            event: String(entry.event ?? "update"),
            actor: String(entry.actor ?? "system"),
            detail: String(entry.detail ?? ""),
        });
    }
    for (const a of legActions) {
        chronology.push({
            timestamp: String(a.executed_at ?? a.requested_at),
            source: "response_action",
            event: String(a.action_type),
            actor: String(a.actor),
            detail: `Legacy response '${a.action_type}' status=${a.status}${a.approval_note ? ` (${a.approval_note})` : ""}`,
        });
    }
    for (const e of p5Execs) {
        chronology.push({
            timestamp: String(e.executed_at ?? e.decided_at ?? e.requested_at),
            source: "soar_execution",
            event: String(e.execution_uid),
            actor: String(e.approved_by ?? e.requested_by ?? "soar"),
            detail: `SOAR '${e.action_type}' on '${e.target_ref}' status=${e.status}${e.outcome_message ? ` - ${e.outcome_message}` : ""}`,
        });
    }
    chronology.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    // Attack classification & MITRE mapping
    const primaryDet = detections[0];
    const threatCategory = primaryDet?.threat_category ? String(primaryDet.threat_category) : null;
    const scenarioTag = primaryDet?.scenario_tag ? String(primaryDet.scenario_tag) : null;
    const mitre = deriveMitreTechniques({ title: String(inc.title), threatCategory: threatCategory ?? "", scenarioTag });
    const matchedRules = Array.from(new Map(detections.flatMap((d) => parseJsonSafe(d.matched_rules_json, []).map((mr) => [mr.rule_uid, mr]))).values());
    // Business impact assessment derived strictly from Digital Twin reachability & criticality
    const blast = buildBlastRadius(db, String(inc.node_code));
    const critNum = Number(inc.criticality);
    const impactLevel = critNum >= 5 || String(inc.severity) === "CRITICAL" || blast.reachable_critical_databases.length > 0
        ? "SEVERE"
        : critNum >= 4 || String(inc.severity) === "HIGH"
            ? "HIGH"
            : "MODERATE";
    const actionsPerformed = [
        ...legActions.map((a) => ({
            source: "legacy_response",
            ref: String(a.id),
            action_type: String(a.action_type),
            target: String(inc.node_code),
            status: String(a.status),
            actor: String(a.actor),
            timestamp: String(a.executed_at ?? a.requested_at),
            detail: a.approval_note ? String(a.approval_note) : "",
            state_diff: [],
        })),
        ...p5Execs.map((e) => ({
            source: "soar_orchestrator",
            ref: String(e.execution_uid),
            action_type: String(e.action_type),
            target: String(e.target_ref),
            status: String(e.status),
            actor: String(e.approved_by ?? e.requested_by),
            timestamp: String(e.executed_at ?? e.decided_at ?? e.requested_at),
            detail: String(e.outcome_message ?? ""),
            state_diff: parseJsonSafe(e.state_diff_json, []),
        })),
    ];
    const openAlertsRemaining = detections.filter((d) => String(d.alert_status ?? "open") === "open").length;
    const recoveredVerified = (String(inc.status) === "recovered" || String(inc.status) === "dismissed") && String(inc.node_status) === "healthy";
    const firstDet = detections[0];
    const execSummary = [
        `Incident ${inc.incident_uid} (${inc.severity}, status: ${inc.status}) was recorded on synthetic asset ${inc.node_code} (${inc.zone}, criticality ${inc.criticality}/5) at ${inc.created_at}.`,
        firstDet
            ? `Primary detection ${firstDet.detection_uid} classified "${threatCategory ?? "no category recorded"}" with risk score ${inc.risk_score}/100 and confidence ${Math.round(Number(firstDet.confidence) * 100)}%.`
            : `Risk score assessed at ${inc.risk_score}/100 from stored incident state.`,
        actionsPerformed.length > 0
            ? `${actionsPerformed.length} defensive action record(s) exist (${actionsPerformed.filter((a) => a.status === "executed" || a.status === "SIMULATED_EXECUTED").length} executed).`
            : `No defensive response actions have been executed against this incident yet.`,
        `Current asset status is "${inc.node_status}"; recovery verified: ${recoveredVerified ? "YES" : "NO"}.`,
    ].join(" ");
    const recommendations = recsRaw.map((r) => ({
        title: String(r.title),
        action_type: String(r.action_type),
        rationale: String(r.rationale),
        expected_impact: String(r.expected_impact),
        priority: Number(r.priority),
        approval_status: String(r.approval_status),
    }));
    return {
        report_uid: `RPT-${String(inc.incident_uid)}`,
        generated_at: utcNowIso(),
        data_provenance: "stored_sqlite_records_only",
        synthetic_disclaimer: "All events, assets, classifications, and defensive actions in this report come from the isolated NEXUS SENTINEL synthetic sandbox.",
        incident: {
            id: incId,
            incident_uid: String(inc.incident_uid),
            p5_incident_uid: inc.p5_incident_uid ? String(inc.p5_incident_uid) : null,
            title: String(inc.title),
            severity: String(inc.severity),
            status: String(inc.status),
            p5_status: p5Inc ? String(p5Inc.status) : null,
            risk_score: Number(inc.risk_score),
            created_at: String(inc.created_at),
            updated_at: String(inc.updated_at),
            closed_at: inc.closed_at ? String(inc.closed_at) : null,
            analyst_decision: inc.analyst_decision ? String(inc.analyst_decision) : null,
        },
        executive_summary: execSummary,
        incident_chronology: chronology,
        affected_assets: Array.from(assetsMap.values()),
        evidence: {
            detections: detections.map((d) => ({
                detection_uid: String(d.detection_uid),
                originating_event_uid: d.originating_event_uid ? String(d.originating_event_uid) : null,
                telemetry_event_uid: d.tel_uid ? String(d.tel_uid) : null,
                detected_at: String(d.detected_at),
                severity: String(d.severity),
                rule_uid: d.rule_uid ? String(d.rule_uid) : null,
                rule_name: d.rule_name ? String(d.rule_name) : null,
                risk_score: d.risk_score !== null && d.risk_score !== undefined ? Number(d.risk_score) : null,
                confidence: Number(d.confidence),
                suppressed_count: Number(d.suppressed_count ?? 0),
                alert_status: String(d.alert_status ?? "open"),
                explanation: String(d.explanation),
                evidence_details: parseJsonSafe(d.evidence_json, {}),
            })),
            ioc_correlations: iocCorrelations.map((c) => ({
                correlation_uid: String(c.correlation_uid),
                indicator_uid: c.indicator_uid ? String(c.indicator_uid) : null,
                match_type: String(c.match_type),
                matched_field: c.matched_field ? String(c.matched_field) : null,
                matched_value: c.matched_value ? String(c.matched_value) : null,
                correlation_score: Number(c.correlation_score),
            })),
        },
        attack_classification: {
            threat_category: threatCategory,
            severity: String(inc.severity),
            risk_score: Number(inc.risk_score),
            source_type: String(inc.source_type ?? "ml_detection"),
            scenario_tag: scenarioTag,
            mitre_techniques: mitre,
            matched_rules: matchedRules,
        },
        business_impact_assessment: {
            impact_level: impactLevel,
            primary_asset_criticality: critNum,
            primary_zone: String(inc.zone),
            prohibited_links_on_asset: connStats.prohibited_links,
            reachable_critical_databases: blast.reachable_critical_databases,
            rationale: `Asset ${inc.node_code} sits in zone '${inc.zone}' (criticality ${critNum}/5) with ${blast.reachable_critical_databases.length} reachable critical database(s) and ${connStats.prohibited_links} prohibited policy link(s).`,
        },
        actions_performed: actionsPerformed,
        recovery_status: {
            incident_status: String(inc.status),
            p5_status: p5Inc ? String(p5Inc.status) : null,
            node_status: String(inc.node_status),
            active_links: connStats.active_links,
            blocked_links: connStats.blocked_links,
            open_alerts_remaining: openAlertsRemaining,
            closed_at: inc.closed_at ? String(inc.closed_at) : null,
            recovered_verified: recoveredVerified,
        },
        recommendations,
    };
}
export function incidentReportToCsv(report) {
    const rows = [
        ["executive_summary", report.incident.incident_uid, report.incident.severity, report.incident.status, report.executive_summary],
        [
            "incident_metadata",
            report.incident.incident_uid,
            report.incident.created_at,
            report.incident.closed_at ?? "",
            `title=${report.incident.title}; risk=${report.incident.risk_score}; analyst_decision=${report.incident.analyst_decision ?? "not recorded"}`,
        ],
        [
            "attack_classification",
            report.attack_classification.threat_category ?? "not recorded",
            report.attack_classification.severity,
            report.attack_classification.source_type,
            `scenario=${report.attack_classification.scenario_tag ?? "not recorded"}; risk=${report.attack_classification.risk_score}`,
        ],
        ...report.attack_classification.mitre_techniques.map((m) => [
            "attack_technique",
            m.technique_id,
            m.name,
            m.tactic,
            m.evidence_basis,
        ]),
        [
            "business_impact",
            report.business_impact_assessment.impact_level,
            report.business_impact_assessment.primary_zone,
            report.business_impact_assessment.primary_asset_criticality,
            report.business_impact_assessment.rationale,
        ],
        ...report.affected_assets.map((a) => [
            "affected_asset",
            a.code,
            a.zone,
            a.current_status,
            `role=${a.role}; criticality=${a.criticality}; risk=${a.risk_score}; ip=${a.synthetic_ip}`,
        ]),
        ...report.business_impact_assessment.reachable_critical_databases.map((d) => [
            "reachable_critical_asset",
            d.target_code,
            d.target_name,
            d.min_hops,
            d.sample_path.join(" -> "),
        ]),
        ...report.evidence.detections.map((d) => [
            "evidence_detection",
            d.detection_uid,
            d.severity,
            d.alert_status,
            `rule=${d.rule_uid ?? d.rule_name}; origin=${d.originating_event_uid}; risk=${d.risk_score}; conf=${d.confidence}; ${d.explanation}`,
        ]),
        ...report.evidence.ioc_correlations.map((c) => [
            "evidence_ioc",
            c.indicator_uid ?? c.correlation_uid,
            c.match_type,
            c.matched_field,
            `value=${c.matched_value ?? "not recorded"}; score=${c.correlation_score}`,
        ]),
        ...report.incident_chronology.map((c) => [
            "chronology",
            c.timestamp,
            c.source,
            c.actor,
            `${c.event}: ${c.detail}`,
        ]),
        ...report.actions_performed.map((a) => [
            "action_performed",
            a.ref,
            a.action_type,
            a.status,
            `target=${a.target}; actor=${a.actor}; ${a.detail}`,
        ]),
        [
            "recovery_status",
            report.recovery_status.incident_status,
            report.recovery_status.node_status,
            report.recovery_status.recovered_verified ? "verified" : "not_verified",
            `active_links=${report.recovery_status.active_links}; blocked_links=${report.recovery_status.blocked_links}; open_alerts=${report.recovery_status.open_alerts_remaining}; closed_at=${report.recovery_status.closed_at ?? "not closed"}`,
        ],
        ...report.recommendations.map((r) => [
            "recommendation",
            `P${r.priority}`,
            r.action_type,
            r.approval_status,
            `${r.title}: ${r.rationale}`,
        ]),
    ];
    return toCsv(["section", "reference", "category_or_type", "status_or_actor", "details"], rows);
}
export function incidentReportToPdf(report) {
    return buildPdfDocument({
        title: `NEXUS SENTINEL Incident Report`,
        subtitle: `${report.incident.incident_uid}  -  ${report.incident.title}`,
        meta: [
            `Severity: ${report.incident.severity}`,
            `Status: ${report.incident.status}`,
            `Risk: ${report.incident.risk_score}/100`,
            `Generated: ${report.generated_at}`,
        ],
        sections: [
            {
                heading: "1. Executive Summary",
                lines: [report.executive_summary, report.synthetic_disclaimer],
            },
            {
                heading: "2. Attack Classification",
                lines: [
                    `Category: ${report.attack_classification.threat_category ?? "No linked category recorded"}  |  Source: ${report.attack_classification.source_type}`,
                    `MITRE ATT&CK: ${report.attack_classification.mitre_techniques.map((m) => `${m.technique_id} ${m.name} (${m.tactic})`).join("; ") || "None"}`,
                    `Matched Rules: ${report.attack_classification.matched_rules.map((r) => `${r.rule_uid} ${r.rule_name}`).join("; ") || "None"}`,
                ],
            },
            {
                heading: "3. Affected Assets",
                lines: report.affected_assets.map((a) => `- [${a.role}] ${a.code} (${a.name}) | zone=${a.zone} | status=${a.current_status} | crit=${a.criticality}/5 | risk=${a.risk_score}`),
            },
            {
                heading: "4. Business Impact Assessment",
                lines: [
                    `Impact Level: ${report.business_impact_assessment.impact_level}`,
                    report.business_impact_assessment.rationale,
                    report.business_impact_assessment.reachable_critical_databases.length > 0
                        ? `Reachable Critical DBs: ${report.business_impact_assessment.reachable_critical_databases.map((d) => `${d.target_code} (${d.min_hops} hops)`).join(", ")}`
                        : "Reachable Critical DBs: None verified via effective reachability trace.",
                ],
            },
            {
                heading: "5. Incident Chronology",
                lines: report.incident_chronology.length > 0
                    ? report.incident_chronology.map((c) => `- [${c.timestamp}] (${c.source}) ${c.actor}: ${c.detail}`)
                    : ["No chronology records found."],
            },
            {
                heading: "6. Evidence",
                lines: [
                    ...report.evidence.detections.map((d) => `- ${d.detection_uid} (origin ${d.originating_event_uid ?? "n/a"}) | risk=${d.risk_score} | conf=${Math.round(d.confidence * 100)}% | +${d.suppressed_count} suppressed | ${d.explanation}`),
                    ...(report.evidence.detections.length === 0 && report.evidence.ioc_correlations.length === 0
                        ? ["No linked detection or IOC evidence records."]
                        : []),
                    ...report.evidence.ioc_correlations.map((c) => `- IOC ${c.indicator_uid ?? c.correlation_uid}: ${c.matched_field}=${c.matched_value} (${c.match_type}, score=${c.correlation_score})`),
                ],
            },
            {
                heading: "7. Actions Performed",
                lines: report.actions_performed.length > 0
                    ? report.actions_performed.map((a) => `- [${a.status}] ${a.action_type} on ${a.target} by ${a.actor} at ${a.timestamp}: ${a.detail}`)
                    : ["No defensive actions have been executed for this incident."],
            },
            {
                heading: "8. Recovery Status",
                lines: [
                    `Incident Status: ${report.recovery_status.incident_status}  |  Asset Status: ${report.recovery_status.node_status}`,
                    `Links: ${report.recovery_status.active_links} active, ${report.recovery_status.blocked_links} blocked  |  Open Alerts Remaining: ${report.recovery_status.open_alerts_remaining}`,
                    `Recovery Verified: ${report.recovery_status.recovered_verified ? "YES" : "NO"}  |  Closed At: ${report.recovery_status.closed_at ?? "Still open"}`,
                ],
            },
            {
                heading: "9. Recommendations",
                lines: report.recommendations.length > 0
                    ? report.recommendations.map((r) => `- [P${r.priority} / ${r.approval_status}] ${r.title}: ${r.rationale}`)
                    : ["No recommendation records are attached to this incident."],
            },
        ],
    });
}
export function analyticsOverviewToCsv(data) {
    const rows = [
        ["summary", "total_incidents", data.total_incidents, ""],
        ["summary", "resolution_rate_pct", data.resolution_rate, ""],
        ["summary", "network_health_score", data.network_health_score, ""],
        ["summary", "total_detections", data.total_detections, ""],
        ["summary", "precision_pct", data.detection_performance.precision_pct, ""],
        ["summary", "false_positive_rate_pct", data.false_positive_analysis.false_positive_rate_pct, ""],
        ["summary", "mttd_seconds", data.response_performance.mttd_seconds ?? "N/A", `samples=${data.response_performance.mttd_samples}`],
        ["summary", "mttr_seconds", data.response_performance.mttr_seconds ?? "N/A", `samples=${data.response_performance.mttr_samples}`],
        ...data.category_distribution.map((c) => ["category_distribution", c.category, c.count, ""]),
        ...data.severity_distribution.map((s) => [
            "detection_severity",
            s.severity,
            s.count,
            "",
        ]),
        ...data.incident_severity_analysis.map((s) => [
            "incident_severity",
            s.severity,
            s.total,
            `open=${s.open}; resolved=${s.resolved}; avg_risk=${s.avg_risk_score}`,
        ]),
        ...data.top_risk_nodes.map((n) => [
            "asset_risk_ranking",
            n.code,
            n.risk_score,
            `zone=${n.zone}; status=${n.status}; detections=${n.detections}; open_incidents=${n.open_incidents}`,
        ]),
        ...data.detection_performance.by_rule.map((r) => [
            "detection_rule_performance",
            r.rule_uid,
            r.hits,
            `name=${r.name}; engine=${r.rule_type}; false_positives=${r.fp_count}; suppressed=${r.suppressed}`,
        ]),
        ...data.false_positive_analysis.by_category.map((c) => [
            "false_positive_category",
            c.category,
            c.false_positives,
            `total=${c.total}; rate_pct=${c.fp_rate_pct}`,
        ]),
        ...data.threat_trends.map((t) => [
            "historical_trend",
            t.hour,
            t.detections,
            `telemetry=${t.events}; critical=${t.critical_detections ?? 0}`,
        ]),
        ...data.network_health_history.map((h) => [
            "posture_index",
            h.hour,
            h.health_score,
            `exposure_index=${h.exposure_score}; detections=${h.detections}; incidents=${h.incidents ?? 0}; critical_incidents=${h.critical_incidents ?? 0}`,
        ]),
        ...data.simulation_runs.map((run) => [
            "simulation_run",
            run.session_uid,
            run.scenario,
            run.status,
            `seed=${run.seed}; events=${run.events_processed}; detections=${run.detections_created}; incidents=${run.incidents_created}; defense_score=${run.defense_score ?? "N/A"}; outcome=${run.outcome ?? "not recorded"}`,
        ]),
    ];
    return toCsv(["section", "metric_or_entity", "value", "notes"], rows);
}
export function analyticsOverviewToPdf(data) {
    return buildPdfDocument({
        title: "NEXUS SENTINEL Threat Analytics Report",
        subtitle: `Executive Security Analytics & Effectiveness Summary`,
        meta: [
            `Window: ${data.time_range_hours > 0 ? `${data.time_range_hours}h` : "All Time"}`,
            `Health: ${data.network_health_score}%`,
            `Generated: ${data.generated_at}`,
        ],
        sections: [
            {
                heading: "Executive Metrics",
                lines: [
                    `Total Assets: ${data.total_nodes}  |  Telemetry Events: ${data.total_telemetry_events}  |  Detections: ${data.total_detections}`,
                    `Total Incidents: ${data.total_incidents}  |  Resolved: ${data.resolved_incidents} (${data.resolution_rate}%)`,
                    `MTTD: ${data.response_performance.mttd_seconds !== null ? `${data.response_performance.mttd_seconds}s` : "N/A"} (${data.response_performance.mttd_samples} samples)  |  MTTR: ${data.response_performance.mttr_seconds !== null ? `${data.response_performance.mttr_seconds}s` : "N/A"} (${data.response_performance.mttr_samples} samples)`,
                ],
            },
            {
                heading: "Detection Performance & False-Positive Analysis",
                lines: [
                    `True Positives: ${data.detection_performance.true_positives}  |  False Positives: ${data.detection_performance.false_positives}  |  Precision: ${data.detection_performance.precision_pct ?? "N/A"}%`,
                    `Detection Rate: ${data.detection_performance.detection_rate_pct ?? "N/A"}%  |  Duplicates Suppressed: ${data.detection_performance.suppressed_duplicates} (${data.detection_performance.suppression_ratio_pct}%)`,
                    `False-Positive Rate: ${data.false_positive_analysis.false_positive_rate_pct}%`,
                    ...data.false_positive_analysis.by_category.map((c) => `- ${c.category}: ${c.false_positives}/${c.total} false positives (${c.fp_rate_pct}%)`),
                ],
            },
            {
                heading: "Incident Severity Analysis",
                lines: data.incident_severity_analysis.map((s) => `- ${s.severity}: total=${s.total}, open=${s.open}, resolved=${s.resolved}, avg_risk=${s.avg_risk_score}`),
            },
            {
                heading: "Attack Category Distribution",
                lines: data.category_distribution.length > 0
                    ? data.category_distribution.map((c) => `- ${c.category}: ${c.count}`)
                    : ["No detection categories recorded in selected window."],
            },
            {
                heading: "Top Asset Risk Rankings",
                lines: data.top_risk_nodes.map((n) => `- ${n.code} (${n.node_type}, ${n.zone}): status=${n.status}, risk=${n.risk_score}, det=${n.detections}, open_inc=${n.open_incidents}`),
            },
            {
                heading: "Response Effectiveness",
                lines: [
                    `Approvals: ${data.response_performance.approvals}  |  Rejections: ${data.response_performance.rejections}  |  Recoveries: ${data.response_performance.recoveries}`,
                    `Failed Actions: ${data.response_performance.failed_actions}  |  Rolled Back: ${data.response_performance.rolled_back_actions}  |  Playbook Runs: ${data.response_performance.playbook_runs}`,
                    `Containment Success Rate: ${data.response_performance.containment_success_rate_pct ?? "N/A"}%  |  Audit Events: ${data.response_performance.audit_events}`,
                ],
            },
            {
                heading: "Security Posture Index (derived from stored activity)",
                lines: data.network_health_history.map((h) => `- ${h.hour}: posture index=${h.health_score}, exposure index=${h.exposure_score}, telemetry=${h.events}, detections=${h.detections}, incidents=${h.incidents ?? 0}`),
            },
            {
                heading: "Stored Simulation Sessions",
                lines: data.simulation_runs.length > 0
                    ? data.simulation_runs.map((run) => `- ${run.session_uid} (${run.scenario}, ${run.status}, seed=${run.seed}): events=${run.events_processed}, detections=${run.detections_created}, incidents=${run.incidents_created}, defense=${run.defense_score ?? "N/A"}, outcome=${run.outcome ?? "not recorded"}`)
                    : ["No simulation session records are available."],
            },
        ],
    });
}
function summarizePeriod(db, startIso, endIso) {
    const tel = db.prepare("SELECT COUNT(*) as c FROM telemetry_events WHERE timestamp >= ? AND timestamp < ?").get(startIso, endIso).c;
    const detAgg = db
        .prepare(`SELECT COUNT(*) as c,
              COALESCE(AVG(confidence), 0) as mean_conf,
              COALESCE(SUM(CASE WHEN t.synthetic_label = 'normal' OR COALESCE(d.alert_status, 'open') = 'dismissed' THEN 1 ELSE 0 END), 0) as fp,
              COALESCE(SUM(suppressed_count), 0) as suppressed,
              COALESCE(SUM(CASE WHEN d.severity IN ('CRITICAL', 'HIGH') THEN 1 ELSE 0 END), 0) as high_crit
       FROM threat_detections d
       LEFT JOIN telemetry_events t ON d.telemetry_event_id = t.id
       WHERE d.detected_at >= ? AND d.detected_at < ?`)
        .get(startIso, endIso);
    const inc = db.prepare("SELECT COUNT(*) as c FROM security_incidents WHERE created_at >= ? AND created_at < ?").get(startIso, endIso).c;
    const execCount = db
        .prepare("SELECT COUNT(*) as c FROM response_actions WHERE requested_at >= ? AND requested_at < ? AND status = 'executed'")
        .get(startIso, endIso).c +
        db
            .prepare("SELECT COUNT(*) as c FROM phase5_response_executions WHERE requested_at >= ? AND requested_at < ? AND status = 'SIMULATED_EXECUTED'")
            .get(startIso, endIso).c;
    const timing = computeMttdMttr(db, startIso, endIso);
    return {
        start: startIso,
        end: endIso,
        telemetry_events: tel,
        detections: detAgg.c,
        high_critical_detections: detAgg.high_crit,
        suppressed_duplicates: detAgg.suppressed,
        incidents_opened: inc,
        executed_responses: execCount,
        mean_confidence: roundTo(detAgg.mean_conf, 3),
        false_positive_rate_pct: detAgg.c > 0 ? roundTo((detAgg.fp / detAgg.c) * 100, 1) : 0,
        mttd_seconds: timing.mttd_seconds,
    };
}
export function buildComparisonReport(db, opts) {
    if (opts.mode === "runs") {
        const runs = db
            .prepare("SELECT * FROM simulation_sessions ORDER BY id DESC LIMIT 20")
            .all();
        const rowA = opts.runA ? runs.find((r) => Number(r.id) === opts.runA) : runs[0];
        const rowB = opts.runB ? runs.find((r) => Number(r.id) === opts.runB) : runs[1];
        if (!rowA || !rowB || Number(rowA.id) === Number(rowB.id)) {
            throw new AppHttpError(404, "Select two distinct stored simulation sessions for comparison.");
        }
        const fmt = (r) => {
            const rep = parseJsonSafe(r.evaluation_report_json, {});
            return {
                id: Number(r.id),
                session_uid: String(r.session_uid),
                scenario: String(r.scenario),
                status: String(r.status),
                seed: Number(r.seed),
                ticks: Number(r.tick_count),
                events_processed: Number(r.events_processed),
                detections_created: Number(r.detections_created),
                incidents_created: Number(r.incidents_created),
                defense_score: rep.defense_score !== undefined ? Number(rep.defense_score) : null,
                detection_rate_pct: rep.detection_rate_pct !== undefined ? Number(rep.detection_rate_pct) : null,
                containment_coverage_pct: rep.containment_coverage_pct !== undefined ? Number(rep.containment_coverage_pct) : null,
                outcome: rep.outcome ? String(rep.outcome) : null,
            };
        };
        const a = fmt(rowA);
        const b = fmt(rowB);
        const metrics = [
            { metric: "Ticks Executed", label_a: a.ticks, label_b: b.ticks, delta: a.ticks - b.ticks },
            { metric: "Events Processed", label_a: a.events_processed, label_b: b.events_processed, delta: a.events_processed - b.events_processed },
            { metric: "Detections Created", label_a: a.detections_created, label_b: b.detections_created, delta: a.detections_created - b.detections_created },
            { metric: "Incidents Opened", label_a: a.incidents_created, label_b: b.incidents_created, delta: a.incidents_created - b.incidents_created },
            {
                metric: "Defense Score",
                label_a: a.defense_score ?? "N/A",
                label_b: b.defense_score ?? "N/A",
                delta: a.defense_score !== null && b.defense_score !== null ? roundTo(a.defense_score - b.defense_score, 1) : null,
            },
            {
                metric: "Detection Rate (%)",
                label_a: a.detection_rate_pct ?? "N/A",
                label_b: b.detection_rate_pct ?? "N/A",
                delta: a.detection_rate_pct !== null && b.detection_rate_pct !== null
                    ? roundTo(a.detection_rate_pct - b.detection_rate_pct, 1)
                    : null,
            },
        ];
        return { mode: "runs", run_a: a, run_b: b, metrics, generated_at: utcNowIso(), data_provenance: "stored_sqlite_records_only" };
    }
    const h = Math.max(1, Math.min(opts.hours ?? 24, 168));
    const nowMs = Date.now();
    const cur = summarizePeriod(db, new Date(nowMs - h * 3600_000).toISOString(), new Date(nowMs).toISOString());
    const prev = summarizePeriod(db, new Date(nowMs - 2 * h * 3600_000).toISOString(), new Date(nowMs - h * 3600_000).toISOString());
    const pct = (a, b) => (b === 0 ? null : roundTo(((a - b) / b) * 100, 1));
    return {
        mode: "periods",
        hours: h,
        current_period: cur,
        prior_period: prev,
        metrics: [
            { metric: "Telemetry Events", label_a: cur.telemetry_events, label_b: prev.telemetry_events, delta: cur.telemetry_events - prev.telemetry_events, pct_change: pct(cur.telemetry_events, prev.telemetry_events) },
            { metric: "Detections", label_a: cur.detections, label_b: prev.detections, delta: cur.detections - prev.detections, pct_change: pct(cur.detections, prev.detections) },
            { metric: "High / Critical Alerts", label_a: cur.high_critical_detections, label_b: prev.high_critical_detections, delta: cur.high_critical_detections - prev.high_critical_detections, pct_change: pct(cur.high_critical_detections, prev.high_critical_detections) },
            { metric: "Duplicates Suppressed", label_a: cur.suppressed_duplicates, label_b: prev.suppressed_duplicates, delta: cur.suppressed_duplicates - prev.suppressed_duplicates, pct_change: pct(cur.suppressed_duplicates, prev.suppressed_duplicates) },
            { metric: "Incidents Opened", label_a: cur.incidents_opened, label_b: prev.incidents_opened, delta: cur.incidents_opened - prev.incidents_opened, pct_change: pct(cur.incidents_opened, prev.incidents_opened) },
            { metric: "SOAR Responses Executed", label_a: cur.executed_responses, label_b: prev.executed_responses, delta: cur.executed_responses - prev.executed_responses, pct_change: pct(cur.executed_responses, prev.executed_responses) },
            { metric: "False-Positive Rate (%)", label_a: cur.false_positive_rate_pct, label_b: prev.false_positive_rate_pct, delta: roundTo(cur.false_positive_rate_pct - prev.false_positive_rate_pct, 1), pct_change: pct(cur.false_positive_rate_pct, prev.false_positive_rate_pct) },
        ],
        generated_at: utcNowIso(),
        data_provenance: "stored_sqlite_records_only",
    };
}
