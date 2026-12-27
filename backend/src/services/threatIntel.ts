import net from "node:net";
import type { SqliteDb } from "../db/sqlite.js";
import type { SharedEventBus } from "../events/bus.js";
import { AppHttpError, type IOCType, type Severity } from "../types.js";
import { clamp, parseJsonSafe, roundTo, uid, utcNowIso } from "../utils/security.js";
import { recordPhase5Audit } from "./audit.js";

export function normalizeIOCValue(iocType: IOCType, rawValue: string): string {
  const val = rawValue.trim();
  if (!val) throw new AppHttpError(422, "IOC value cannot be empty");

  if (iocType === "ipv4") {
    if (net.isIPv4(val) === false) {
      throw new AppHttpError(422, `Invalid IPv4 indicator: '${val}'`);
    }
    return val;
  }
  if (iocType === "domain") {
    const clean = val.toLowerCase().replace(/\.+$/, "");
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(clean)) {
      throw new AppHttpError(422, `Invalid domain indicator: '${val}'`);
    }
    return clean;
  }
  if (iocType === "url") {
    try {
      const parsed = new URL(val);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("bad scheme");
      }
      return parsed.toString();
    } catch {
      throw new AppHttpError(422, `Invalid URL indicator: '${val}'`);
    }
  }
  if (iocType === "sha256") {
    const clean = val.toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(clean)) {
      throw new AppHttpError(422, "Invalid SHA-256 hash indicator (must be 64 hex chars)");
    }
    return clean;
  }
  if (iocType === "md5") {
    const clean = val.toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(clean)) {
      throw new AppHttpError(422, "Invalid MD5 hash indicator (must be 32 hex chars)");
    }
    return clean;
  }
  throw new AppHttpError(422, `Unsupported ioc_type: '${iocType}'`);
}

export function ensureDefaultSource(db: SqliteDb, sourceName = "default-local-feed"): number {
  const existing = db.prepare("SELECT id FROM threat_intel_sources WHERE name = ?").get(sourceName) as
    | { id: number }
    | undefined;
  if (existing) return existing.id;

  const info = db
    .prepare(
      `INSERT INTO threat_intel_sources (source_uid, name, source_type, reliability_score, enabled, metadata_json, created_at)
       VALUES (?, ?, 'synthetic_local_feed', 0.9, 1, '{"simulated":true}', ?)`,
    )
    .run(uid("SRC"), sourceName, utcNowIso());
  return Number(info.lastInsertRowid);
}

export function formatIndicatorRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    indicator_uid: String(row.indicator_uid),
    source_id: Number(row.source_id),
    ioc_type: String(row.ioc_type),
    raw_value: String(row.raw_value),
    normalized_value: String(row.normalized_value),
    status: String(row.status),
    confidence: Number(row.confidence),
    severity: String(row.severity),
    tags_json: parseJsonSafe<string[]>(row.tags_json as string, []),
    provenance_json: parseJsonSafe<Array<Record<string, unknown>>>(row.provenance_json as string, []),
    first_seen: String(row.first_seen),
    last_seen: String(row.last_seen),
    expires_at: row.expires_at ? String(row.expires_at) : null,
  };
}

export function ingestIOC(
  db: SqliteDb,
  payload: {
    ioc_type: IOCType;
    value: string;
    source_name?: string;
    severity?: Severity;
    confidence?: number;
    tags?: string[];
  },
  actor: string,
  eventBus?: SharedEventBus,
) {
  const normalized = normalizeIOCValue(payload.ioc_type, payload.value);
  const srcName = payload.source_name?.trim() || "default-local-feed";
  const sourceId = ensureDefaultSource(db, srcName);
  const now = utcNowIso();
  const sev = payload.severity ?? "HIGH";
  const conf = roundTo(clamp(payload.confidence ?? 0.85, 0.05, 1.0), 3);

  const existing = db
    .prepare("SELECT * FROM threat_indicators WHERE ioc_type = ? AND normalized_value = ?")
    .get(payload.ioc_type, normalized) as Record<string, unknown> | undefined;

  if (existing) {
    const mergedTags = Array.from(
      new Set([...parseJsonSafe<string[]>(existing.tags_json as string, []), ...(payload.tags ?? [])]),
    );
    const prov = parseJsonSafe<Array<Record<string, unknown>>>(existing.provenance_json as string, []);
    prov.push({ source: srcName, seen_at: now });
    db.prepare(
      `UPDATE threat_indicators
       SET last_seen = ?, confidence = MAX(confidence, ?), tags_json = ?, provenance_json = ?
       WHERE id = ?`,
    ).run(now, conf, JSON.stringify(mergedTags), JSON.stringify(prov.slice(-10)), existing.id as number);

    const row = db.prepare("SELECT * FROM threat_indicators WHERE id = ?").get(existing.id as number) as Record<string, unknown>;
    return { created: false, indicator: formatIndicatorRow(row) };
  }

  const indUid = uid("IOC");
  const info = db
    .prepare(
      `INSERT INTO threat_indicators
       (indicator_uid, source_id, ioc_type, raw_value, normalized_value, status, confidence, severity, tags_json, provenance_json, first_seen, last_seen)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      indUid,
      sourceId,
      payload.ioc_type,
      payload.value.trim(),
      normalized,
      conf,
      sev,
      JSON.stringify(payload.tags ?? []),
      JSON.stringify([{ source: srcName, first_seen: now }]),
      now,
      now,
    );

  recordPhase5Audit(db, {
    actor,
    action: "ioc.ingested",
    objectType: "ti_indicator",
    objectId: indUid,
    details: { ioc_type: payload.ioc_type, value: normalized },
  });

  const row = db.prepare("SELECT * FROM threat_indicators WHERE id = ?").get(Number(info.lastInsertRowid)) as Record<string, unknown>;
  const formatted = formatIndicatorRow(row);
  if (eventBus) {
    eventBus.publish(
      {
        event_type: "threat_intel",
        channel: "threat_intel",
        source_module: "threat_intel",
        entity_type: "ti_indicator",
        entity_id: indUid,
        severity: sev,
        payload: { action: "ingested", ioc_type: payload.ioc_type, value: normalized },
      },
      db,
    );
  }
  return { created: true, indicator: formatted };
}

export function enrichIndicator(db: SqliteDb, indicatorUid: string, actor: string) {
  const ind = db
    .prepare("SELECT * FROM threat_indicators WHERE indicator_uid = ?")
    .get(indicatorUid) as Record<string, unknown> | undefined;
  if (!ind) throw new AppHttpError(404, `Indicator '${indicatorUid}' not found`);

  const tags = parseJsonSafe<string[]>(ind.tags_json as string, []);
  const enrUid = uid("ENR");
  const now = utcNowIso();
  const actors = tags.includes("c2") ? ["SIM-APT-29", "SYNTH-SHADOW-FIN"] : ["SIM-SCAN-GROUP"];
  const campaigns = ["SIM-OP-SOLARIS", "SYNTH-EXFIL-WAVE"];
  const related = [
    String(ind.ioc_type) === "ipv4" ? "c2-sim.nexus.invalid" : "198.51.100.42",
    "203.0.113.77",
  ];
  const conf = roundTo(clamp(Number(ind.confidence) * 0.96, 0.5, 0.99), 3);
  const summary = `Simulated local threat feed enrichment for ${ind.ioc_type}:${ind.normalized_value} (synthetic threat actor cluster ${actors[0]}). No external OSINT API was contacted.`;

  db.prepare(
    `INSERT INTO ioc_enrichments
     (enrichment_uid, indicator_id, adapter_name, is_simulated, normalized_confidence, freshness_status,
      related_iocs_json, threat_actors_json, campaigns_json, summary, enriched_at)
     VALUES (?, ?, 'local-deterministic-mock-enrichment', 1, ?, 'fresh', ?, ?, ?, ?, ?)`,
  ).run(
    enrUid,
    ind.id as number,
    conf,
    JSON.stringify(related),
    JSON.stringify(actors),
    JSON.stringify(campaigns),
    summary,
    now,
  );

  recordPhase5Audit(db, {
    actor,
    action: "ioc.enriched",
    objectType: "ti_indicator",
    objectId: indicatorUid,
    details: { enrichment_uid: enrUid, simulated: true },
  });

  return {
    enrichment_uid: enrUid,
    adapter_name: "local-deterministic-mock-enrichment",
    is_simulated: true,
    normalized_confidence: conf,
    freshness_status: "fresh",
    related_iocs: related,
    threat_actors: actors,
    campaigns,
    summary,
    enriched_at: now,
  };
}

export function correlateObservables(
  db: SqliteDb,
  params: {
    telemetryEventId?: number | null;
    detectionId?: number | null;
    nodeId?: number | null;
    sourceIp?: string | null;
    destinationIp?: string | null;
    domain?: string | null;
    url?: string | null;
    fileHash?: string | null;
    anomalyScore?: number | null;
  },
  actor: string,
) {
  const candidates: Array<{ field: string; iocType: IOCType; value: string }> = [];
  if (params.destinationIp?.trim()) candidates.push({ field: "destination_ip", iocType: "ipv4", value: params.destinationIp.trim() });
  if (params.sourceIp?.trim()) candidates.push({ field: "source_ip", iocType: "ipv4", value: params.sourceIp.trim() });
  if (params.domain?.trim()) candidates.push({ field: "domain", iocType: "domain", value: params.domain.trim().toLowerCase() });
  if (params.url?.trim()) candidates.push({ field: "url", iocType: "url", value: params.url.trim() });
  if (params.fileHash?.trim()) {
    const h = params.fileHash.trim().toLowerCase();
    candidates.push({ field: "file_hash", iocType: h.length === 32 ? "md5" : "sha256", value: h });
  }

  const now = utcNowIso();
  const createdCorrelations: Array<Record<string, unknown>> = [];

  for (const cand of candidates) {
    const matched = db
      .prepare(
        `SELECT * FROM threat_indicators
         WHERE ioc_type = ? AND normalized_value = ? AND status = 'active'`,
      )
      .get(cand.iocType, cand.value) as Record<string, unknown> | undefined;

    if (matched) {
      const score = roundTo(clamp(Number(matched.confidence) * 0.75 + (params.anomalyScore ?? 0.7) * 0.25, 0.65, 0.99), 3);
      const corrUid = uid("CORR");
      const expl = `Direct active IOC match (${matched.indicator_uid}) on observable ${cand.field}='${cand.value}' (${matched.severity}).`;
      const info = db
        .prepare(
          `INSERT INTO threat_correlations
           (correlation_uid, indicator_id, telemetry_event_id, detection_id, node_id, match_type, matched_field, matched_value, correlation_score, status, explanation, created_at)
           VALUES (?, ?, ?, ?, ?, 'direct_ioc_match', ?, ?, ?, 'active', ?, ?)`,
        )
        .run(
          corrUid,
          matched.id as number,
          params.telemetryEventId ?? null,
          params.detectionId ?? null,
          params.nodeId ?? null,
          cand.field,
          cand.value,
          score,
          expl,
          now,
        );
      createdCorrelations.push({
        id: Number(info.lastInsertRowid),
        correlation_uid: corrUid,
        indicator_id: Number(matched.id),
        match_type: "direct_ioc_match",
        matched_field: cand.field,
        matched_value: cand.value,
        correlation_score: score,
        status: "active",
        explanation: expl,
        created_at: now,
      });
    }
  }

  if (createdCorrelations.length === 0 && (params.anomalyScore ?? 0) >= 0.6 && candidates.length > 0) {
    const corrUid = uid("CORR");
    const primary = candidates[0];
    const score = roundTo(clamp((params.anomalyScore ?? 0.65) * 0.6, 0.35, 0.68), 3);
    const expl = `Contextual behavioral association recorded for high-anomaly observable ${primary.field}='${primary.value}' (no known feed IOC match).`;
    const info = db
      .prepare(
        `INSERT INTO threat_correlations
         (correlation_uid, indicator_id, telemetry_event_id, detection_id, node_id, match_type, matched_field, matched_value, correlation_score, status, explanation, created_at)
         VALUES (?, NULL, ?, ?, ?, 'contextual_association', ?, ?, ?, 'active', ?, ?)`,
      )
      .run(
        corrUid,
        params.telemetryEventId ?? null,
        params.detectionId ?? null,
        params.nodeId ?? null,
        primary.field,
        primary.value,
        score,
        expl,
        now,
      );
    createdCorrelations.push({
      id: Number(info.lastInsertRowid),
      correlation_uid: corrUid,
      indicator_id: null,
      match_type: "contextual_association",
      matched_field: primary.field,
      matched_value: primary.value,
      correlation_score: score,
      status: "active",
      explanation: expl,
      created_at: now,
    });
  }

  if (createdCorrelations.length > 0) {
    recordPhase5Audit(db, {
      actor,
      action: "threat.correlated",
      objectType: "threat_correlation",
      objectId: String(createdCorrelations[0].correlation_uid),
      details: { matches: createdCorrelations.length },
    });
  }

  return createdCorrelations;
}
