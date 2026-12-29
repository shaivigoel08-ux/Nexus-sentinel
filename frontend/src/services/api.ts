import { resolveApiConfig } from "@/services/config";

const apiConfig = resolveApiConfig();

export const API_BASE = apiConfig.baseUrl ?? "";
export const API_DOCS_URL = apiConfig.docsUrl;
export const API_CONFIG_ERROR = apiConfig.error;
export const DEFAULT_TIMEOUT_MS = 45000;

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }

  get isUnauthorized(): boolean {
    return this.status === 401 || this.status === 403 || this.status === 503;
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

async function parseErrorDetail(response: Response): Promise<string> {
  let detail = `Request failed (${response.status})`;
  try {
    const body = await response.json();
    if (typeof body?.detail === "string") {
      detail = body.detail;
    } else if (Array.isArray(body?.detail)) {
      detail = body.detail
        .map((d: { msg?: string; loc?: Array<string | number> }) => {
          const loc = Array.isArray(d.loc) ? d.loc.slice(1).join(".") : "";
          return loc ? `${loc}: ${d.msg || "Validation error"}` : d.msg || "Validation error";
        })
        .join("; ");
    }
  } catch {
    // keep generic error without exposing raw HTML/tracebacks
  }
  return detail;
}

async function safeFetch(url: string, init: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  if (typeof window === "undefined") {
    throw new ApiError(0, "Backend requests are only executed in the browser.");
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const callerSignal = init.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(408, `Request timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(0, "Backend unavailable: unable to reach the NEXUS SENTINEL API server.");
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

export async function apiGet<T>(
  path: string,
  params?: Record<string, string | number | boolean | undefined | null>,
  signal?: AbortSignal,
  headers: Record<string, string> = {},
): Promise<T> {
  const url = buildUrl(path, params);
  const init: RequestInit = {
    method: "GET",
    headers: { Accept: "application/json", ...headers },
    cache: "no-store",
    signal,
  };

  let response: Response;
  try {
    response = await safeFetch(url, init);
  } catch (err) {
    // One silent retry on transient cold-start timeout for idempotent GET requests
    if (err instanceof ApiError && err.status === 408 && !signal?.aborted) {
      response = await safeFetch(url, init);
    } else {
      throw err;
    }
  }
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorDetail(response));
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
    throw new ApiError(response.status, await parseErrorDetail(response));
  }
  return (await response.json()) as T;
}

export async function apiPatch<T>(
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await safeFetch(buildUrl(path), {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorDetail(response));
  }
  return (await response.json()) as T;
}

export async function apiDelete<T>(
  path: string,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await safeFetch(buildUrl(path), {
    method: "DELETE",
    headers: {
      Accept: "application/json",
      ...headers,
    },
  });
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorDetail(response));
  }
  return (await response.json()) as T;
}

export function buildApiUrl(
  path: string,
  params?: Record<string, string | number | boolean | undefined | null>,
): string {
  return buildUrl(path, params);
}

export function analystTokenHeader(token: string): Record<string, string> {
  const trimmed = token.trim();
  return trimmed ? { "X-Analyst-Token": trimmed } : {};
}
