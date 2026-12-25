export const DEFAULT_API_BASE = "http://localhost:8000/api/v1";
export const DEFAULT_WS_URL = "ws://localhost:8000/ws";

export interface ApiConfig {
  baseUrl: string | null;
  docsUrl: string | null;
  error: string | null;
}

export interface WsConfig {
  url: string | null;
  error: string | null;
}

export function resolveApiConfig(raw: string | undefined = process.env.NEXT_PUBLIC_API_URL): ApiConfig {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return {
      baseUrl: DEFAULT_API_BASE,
      docsUrl: "http://localhost:8000/docs",
      error: null,
    };
  }

  if (trimmed.startsWith("/")) {
    const normalized = trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
    return {
      baseUrl: normalized,
      docsUrl: null,
      error: null,
    };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return {
        baseUrl: null,
        docsUrl: null,
        error: `Invalid NEXT_PUBLIC_API_URL protocol "${parsed.protocol}". Expected http:, https:, or a relative "/" path.`,
      };
    }
    return {
      baseUrl: trimmed.replace(/\/+$/, ""),
      docsUrl: `${parsed.origin}/docs`,
      error: null,
    };
  } catch {
    return {
      baseUrl: null,
      docsUrl: null,
      error: "Invalid NEXT_PUBLIC_API_URL configuration. Expected a valid http(s) URL or relative path.",
    };
  }
}

export function resolveWsConfig(raw: string | undefined = process.env.NEXT_PUBLIC_WS_URL): WsConfig {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return { url: DEFAULT_WS_URL, error: null };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
      return {
        url: null,
        error: `Invalid NEXT_PUBLIC_WS_URL protocol "${parsed.protocol}". Expected ws: or wss:.`,
      };
    }
    return { url: parsed.toString(), error: null };
  } catch {
    return {
      url: null,
      error: "Invalid NEXT_PUBLIC_WS_URL configuration. Expected a valid ws:// or wss:// URL.",
    };
  }
}
