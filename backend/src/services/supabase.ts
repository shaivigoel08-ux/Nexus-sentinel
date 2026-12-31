import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Settings } from "../config.js";

export type AppRole = "admin" | "analyst" | "viewer";

export interface VerifiedSupabaseUser {
  id: string;
  email: string;
  displayName: string;
  role: AppRole;
  clearanceLevel: string;
}

let cachedAdmin: SupabaseClient | null = null;
let cachedUrl = "";
let cachedKey = "";

export function isSupabaseConfigured(settings: Settings): boolean {
  return Boolean(settings.supabaseUrl && settings.supabaseSecretKey);
}

/**
 * Returns a server-only Supabase admin client (service/secret key).
 * Returns null gracefully when Supabase env vars are not configured.
 */
export function getSupabaseAdminClient(settings: Settings): SupabaseClient | null {
  if (!isSupabaseConfigured(settings)) return null;
  if (cachedAdmin && cachedUrl === settings.supabaseUrl && cachedKey === settings.supabaseSecretKey) {
    return cachedAdmin;
  }
  cachedAdmin = createClient(settings.supabaseUrl, settings.supabaseSecretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedUrl = settings.supabaseUrl;
  cachedKey = settings.supabaseSecretKey;
  return cachedAdmin;
}

/**
 * Validates a Supabase Bearer JWT strictly server-side and reads the
 * authoritative RBAC role from public.profiles (never trusts client role values).
 */
export async function verifySupabaseBearerToken(
  authorizationHeader: string | undefined | null,
  settings: Settings,
): Promise<VerifiedSupabaseUser | null> {
  const raw = (authorizationHeader ?? "").trim();
  if (!raw.toLowerCase().startsWith("bearer ")) return null;
  const jwt = raw.slice(7).trim();
  if (!jwt) return null;

  const admin = getSupabaseAdminClient(settings);
  if (!admin) return null;

  const { data: userData, error: userErr } = await admin.auth.getUser(jwt);
  if (userErr || !userData?.user) return null;

  const { data: profile } = await admin
    .from("profiles")
    .select("role, display_name, clearance_level, active")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profile && profile.active === false) return null;

  const role: AppRole =
    profile?.role === "admin" || profile?.role === "analyst" ? profile.role : "viewer";

  return {
    id: userData.user.id,
    email: userData.user.email ?? "",
    displayName: profile?.display_name ?? userData.user.email?.split("@")[0] ?? "operator",
    role,
    clearanceLevel: profile?.clearance_level ?? "STANDARD",
  };
}

/** Real connectivity health probe (never reports healthy when unconfigured or unreachable). */
export async function checkSupabaseHealth(settings: Settings): Promise<{
  configured: boolean;
  connected: boolean;
  latencyMs: number | null;
  error?: string;
}> {
  const admin = getSupabaseAdminClient(settings);
  if (!admin) {
    return { configured: false, connected: false, latencyMs: null };
  }
  const t0 = Date.now();
  try {
    const { error } = await admin.from("system_settings").select("key").limit(1);
    const latencyMs = Date.now() - t0;
    if (error) {
      return { configured: true, connected: false, latencyMs, error: error.message };
    }
    return { configured: true, connected: true, latencyMs };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      latencyMs: Date.now() - t0,
      error: err instanceof Error ? err.message : "Supabase unreachable",
    };
  }
}
