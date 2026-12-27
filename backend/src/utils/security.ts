import crypto from "node:crypto";
import { AppHttpError } from "../types.js";
import type { Settings } from "../config.js";

/**
 * Mulberry32 deterministic PRNG so seeded simulation, telemetry and topology generation
 * remain 100% reproducible across runs in pure TypeScript.
 */
export class SeededRng {
  private state: number;

  constructor(seed = 42) {
    this.state = (seed >>> 0) || 1;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  uniform(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(minInclusive: number, maxExclusive: number): number {
    return Math.floor(this.uniform(minInclusive, maxExclusive));
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length)];
  }

  normal(mean = 0, std = 1): number {
    const u1 = Math.max(1e-12, this.next());
    const u2 = this.next();
    const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + z * std;
  }
}

export function uid(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`;
}

export function utcNowIso(): string {
  return new Date().toISOString();
}

export function sanitizeText(value: string, maxLength: number, fieldName = "text"): string {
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

export function verifyAnalystToken(
  providedToken: string | undefined | null,
  settings: Settings,
): string {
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

export function paginateMeta(total: number, page: number, pageSize: number) {
  return {
    total,
    page,
    page_size: pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function roundTo(val: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}
