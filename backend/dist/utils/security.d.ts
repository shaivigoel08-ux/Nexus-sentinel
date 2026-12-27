import type { Settings } from "../config.js";
/**
 * Mulberry32 deterministic PRNG so seeded simulation, telemetry and topology generation
 * remain 100% reproducible across runs in pure TypeScript.
 */
export declare class SeededRng {
    private state;
    constructor(seed?: number);
    next(): number;
    uniform(min: number, max: number): number;
    int(minInclusive: number, maxExclusive: number): number;
    pick<T>(items: readonly T[]): T;
    normal(mean?: number, std?: number): number;
}
export declare function uid(prefix: string): string;
export declare function utcNowIso(): string;
export declare function sanitizeText(value: string, maxLength: number, fieldName?: string): string;
export declare function verifyAnalystToken(providedToken: string | undefined | null, settings: Settings): string;
export declare function paginateMeta(total: number, page: number, pageSize: number): {
    total: number;
    page: number;
    page_size: number;
    pages: number;
};
export declare function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T;
export declare function clamp(val: number, min: number, max: number): number;
export declare function roundTo(val: number, digits?: number): number;
