import path from "node:path";

export interface Settings {
  appName: string;
  appVersion: string;
  environment: string;
  debug: boolean;
  host: string;
  port: number;
  databasePath: string;
  operatorId: string;
  analystApiKey: string;
  allowedOrigins: string[];
  simulationTickSeconds: number;
  rateLimitRequests: number;
  rateLimitWindowSeconds: number;
  maxRequestBytes: number;
  llmEnabled: boolean;
  openaiApiKey: string;
  openaiModel: string;
  elevenlabsApiKey: string;
  elevenlabsVoiceId: string;
  elevenlabsModelId: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
  supabaseSecretKey: string;
}

export function loadSettings(): Settings {
  const originsRaw = process.env.ALLOWED_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000";
  const dbPathRaw = process.env.DATABASE_PATH ?? "./nexus_sentinel.db";
  return {
    appName: process.env.APP_NAME ?? "NEXUS SENTINEL",
    appVersion: "2.0.0-ts",
    environment: process.env.ENVIRONMENT ?? "development",
    debug: process.env.DEBUG === "true",
    host: process.env.HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? 8000),
    databasePath: dbPathRaw === ":memory:" ? ":memory:" : path.resolve(dbPathRaw),
    operatorId: (process.env.OPERATOR_ID ?? "").trim(),
    analystApiKey: (process.env.ANALYST_API_KEY ?? "").trim(),
    allowedOrigins: originsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    simulationTickSeconds: Number(process.env.SIMULATION_TICK_SECONDS ?? 2.0),
    rateLimitRequests: Number(process.env.RATE_LIMIT_REQUESTS ?? 300),
    rateLimitWindowSeconds: Number(process.env.RATE_LIMIT_WINDOW_SECONDS ?? 60),
    maxRequestBytes: Number(process.env.MAX_REQUEST_BYTES ?? 1024 * 1024),
    llmEnabled: process.env.LLM_ENABLED === "true",
    openaiApiKey: (process.env.OPENAI_API_KEY ?? "").trim(),
    openaiModel: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    elevenlabsApiKey: (process.env.ELEVENLABS_API_KEY ?? "").trim(),
    elevenlabsVoiceId: (process.env.ELEVENLABS_VOICE_ID ?? "UgBBYS2sOqTuMpoF3BR0").trim(),
    elevenlabsModelId: (process.env.ELEVENLABS_MODEL_ID ?? "eleven_multilingual_v2").trim(),
    supabaseUrl: (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim(),
    supabasePublishableKey: (
      process.env.SUPABASE_PUBLISHABLE_KEY ??
      process.env.SUPABASE_ANON_KEY ??
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
      ""
    ).trim(),
    supabaseSecretKey: (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim(),
  };
}
