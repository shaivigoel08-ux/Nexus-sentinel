import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let serverClient: SupabaseClient | null = null;
let cachedKey = "";
let cachedUrl = "";

export function isServerSupabaseConfigured(): boolean {
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const key = (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return Boolean(url && key);
}

/**
 * Server-only Supabase client for Next.js App Router Route Handlers.
 * NEVER import this module into any client component.
 */
export function getSupabaseServerClient(): SupabaseClient | null {
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const key = (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !key) return null;

  if (!serverClient || cachedUrl !== url || cachedKey !== key) {
    serverClient = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    cachedUrl = url;
    cachedKey = key;
  }
  return serverClient;
}
