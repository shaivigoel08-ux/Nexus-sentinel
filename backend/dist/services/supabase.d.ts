import { type SupabaseClient } from "@supabase/supabase-js";
import type { Settings } from "../config.js";
export type AppRole = "admin" | "analyst" | "viewer";
export interface VerifiedSupabaseUser {
    id: string;
    email: string;
    displayName: string;
    role: AppRole;
    clearanceLevel: string;
}
export declare function isSupabaseConfigured(settings: Settings): boolean;
/**
 * Returns a server-only Supabase admin client (service/secret key).
 * Returns null gracefully when Supabase env vars are not configured.
 */
export declare function getSupabaseAdminClient(settings: Settings): SupabaseClient | null;
/**
 * Validates a Supabase Bearer JWT strictly server-side and reads the
 * authoritative RBAC role from public.profiles (never trusts client role values).
 */
export declare function verifySupabaseBearerToken(authorizationHeader: string | undefined | null, settings: Settings): Promise<VerifiedSupabaseUser | null>;
/** Real connectivity health probe (never reports healthy when unconfigured or unreachable). */
export declare function checkSupabaseHealth(settings: Settings): Promise<{
    configured: boolean;
    connected: boolean;
    latencyMs: number | null;
    error?: string;
}>;
