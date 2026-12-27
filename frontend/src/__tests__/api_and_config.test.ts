import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { analystTokenHeader, ApiError, apiGet, apiPatch, apiPost } from "@/services/api";
import { resolveApiConfig, resolveWsConfig } from "@/services/config";

describe("config & API client", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it("validates API and WebSocket URLs safely", () => {
    expect(resolveApiConfig(undefined).baseUrl).toBe("http://localhost:8000/api/v1");
    expect(resolveApiConfig("/api/v1/").baseUrl).toBe("/api/v1");
    expect(resolveApiConfig("ftp://bad.host").error).toContain("Invalid NEXT_PUBLIC_API_URL");
    expect(resolveWsConfig("wss://example.com/ws").url).toBe("wss://example.com/ws");
    expect(resolveWsConfig("http://bad.ws").error).toContain("Invalid NEXT_PUBLIC_WS_URL");
  });

  it("builds X-Analyst-Token header only when token is non-empty", () => {
    expect(analystTokenHeader("")).toEqual({});
    expect(analystTokenHeader("   ")).toEqual({});
    expect(analystTokenHeader("secret-token")).toEqual({ "X-Analyst-Token": "secret-token" });
  });

  it("handles successful GET, POST, PATCH and auth errors", async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const ok = await apiGet<{ ok: boolean }>("health", { check: 1 }, undefined, { "X-Analyst-Token": "t" });
    expect(ok.ok).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/v1/health?check=1",
      expect.objectContaining({ method: "GET" }),
    );

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Invalid analyst token" }), { status: 403 }),
    );
    await expect(apiPost("threat-intel/indicators", { value: "1.2.3.4" })).rejects.toMatchObject({
      status: 403,
      detail: "Invalid analyst token",
      isUnauthorized: true,
    });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: [{ loc: ["body", "status"], msg: "invalid" }] }), { status: 422 }),
    );
    await expect(apiPatch("threat-intel/indicators/IOC-1/status", { status: "bad" })).rejects.toMatchObject({
      status: 422,
      detail: "status: invalid",
      isUnauthorized: false,
    });
  });

  it("reports backend unavailability cleanly without leaking raw errors", async () => {
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(apiGet("dashboard/overview")).rejects.toBeInstanceOf(ApiError);
  });
});
