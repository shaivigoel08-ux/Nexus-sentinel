import crypto from "node:crypto";
import { AppHttpError } from "../types.js";
/**
 * Mulberry32 deterministic PRNG so seeded simulation, telemetry and topology generation
 * remain 100% reproducible across runs in pure TypeScript.
 */
export class SeededRng {
    state;
    constructor(seed = 42) {
        this.state = (seed >>> 0) || 1;
    }
    next() {
        let t = (this.state += 0x6d2b79f5);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    uniform(min, max) {
        return min + this.next() * (max - min);
    }
    int(minInclusive, maxExclusive) {
        return Math.floor(this.uniform(minInclusive, maxExclusive));
    }
    pick(items) {
        return items[this.int(0, items.length)];
    }
    normal(mean = 0, std = 1) {
        const u1 = Math.max(1e-12, this.next());
        const u2 = this.next();
        const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
        return mean + z * std;
    }
}
export function uid(prefix) {
    return `${prefix}-${crypto.randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`;
}
export function utcNowIso() {
    return new Date().toISOString();
}
export function sanitizeText(value, maxLength, fieldName = "text") {
    // Strip control characters and reject angle brackets for XSS defense.
    const cleaned = value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim();
    if (cleaned.length > maxLength) {
        throw new AppHttpError(422, `${fieldName} exceeds maximum length of ${maxLength}`);
    }
    if (/[<>]/.test(cleaned)) {
        throw new AppHttpError(422, `${fieldName} contains unsupported markup characters`);
    }
    return cleaned;
}
export function verifyAnalystToken(providedToken, settings) {
    const configured = settings.analystApiKey;
    if (!configured) {
        // Open local sandbox mode when ANALYST_API_KEY is not configured.
        return providedToken?.trim() ? "soc-analyst" : "local-sandbox-analyst";
    }
    const token = (providedToken ?? "").trim();
    if (!token) {
        throw new AppHttpError(403, "Valid X-Analyst-Token header is required for this endpoint.");
    }
    const a = Buffer.from(token);
    const b = Buffer.from(configured);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new AppHttpError(403, "Invalid X-Analyst-Token credentials.");
    }
    return "soc-analyst";
}
export function paginateMeta(total, page, pageSize) {
    return {
        total,
        page,
        page_size: pageSize,
        pages: Math.max(1, Math.ceil(total / pageSize)),
    };
}
export function parseJsonSafe(raw, fallback) {
    if (!raw)
        return fallback;
    try {
        return JSON.parse(raw);
    }
    catch {
        return fallback;
    }
}
export function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
}
export function roundTo(val, digits = 2) {
    const factor = 10 ** digits;
    return Math.round(val * factor) / factor;
}
