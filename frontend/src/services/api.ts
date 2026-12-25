import { resolveApiConfig } from "@/services/config";

const apiConfig = resolveApiConfig();

export const API_BASE = apiConfig.baseUrl ?? "";
export const API_DOCS_URL = apiConfig.docsUrl;
export const API_CONFIG_ERROR = apiConfig.error;

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

function buildUrl(path: string, params?: Record<string, string | number | boolean | undefined | null>): string {
  if (apiConfig.error || !apiConfig.baseUrl) {
    throw new ApiError(0, apiConfig.error || "API base URL is not configured");
  }
  const cleanBase = apiConfig.baseUrl === "/" ? "" : apiConfig.baseUrl.replace(/\/+$/, "");
  const cleanPath = path.replace(/^\/+/, "");
  const basePath = `${cleanBase}/${cleanPath}`;
  if (!params) return basePath;

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

async function safeFetch(url: string, init: RequestInit): Promise<Response> {
  if (typeof window === "undefined") {
    throw new ApiError(0, "Backend requests are only executed in the browser.");
  }
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(0, "Backend unavailable: unable to reach the NEXUS SENTINEL API server.");
  }
}

export async function apiGet<T>(
  path: string,
  params?: Record<string, string | number | boolean | undefined | null>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await safeFetch(buildUrl(path, params), {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body?.detail === "string") detail = body.detail;
      else if (Array.isArray(body?.detail)) {
        detail = body.detail
          .map((d: { msg?: string }) => d.msg || "Validation error")
          .join("; ");
      }
    } catch {
      // keep generic error
    }
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as T;
}

export async function apiPost<T>(
  path: string,
  body: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await safeFetch(buildUrl(path), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const json = await response.json();
      detail = typeof json?.detail === "string" ? json.detail : detail;
    } catch {
      // ignore
    }
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as T;
}

export async function apiPatch<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const response = await safeFetch(buildUrl(path), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const json = await response.json();
      detail = typeof json?.detail === "string" ? json.detail : detail;
    } catch {
      // ignore
    }
    throw new ApiError(response.status, detail);
  }
  return (await response.json()) as T;
}

export function analystTokenHeader(token: string): Record<string, string> {
  return token ? { "X-Analyst-Token": token } : {};
}
