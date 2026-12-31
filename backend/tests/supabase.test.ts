import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

describe("Supabase integration readiness & health", () => {
  it("reports unconfigured gracefully without leaking secret keys or faking connectivity", async () => {
    const built = buildApp({
      databasePath: ":memory:",
      supabaseUrl: "",
      supabaseSecretKey: "",
    });
    try {
      const health = await built.app.inject({ method: "GET", url: "/api/v1/auth/supabase/health" });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toEqual({
        configured: false,
        connected: false,
        latencyMs: null,
      });

      const status = await built.app.inject({ method: "GET", url: "/api/v1/auth/status" });
      expect(status.statusCode).toBe(200);
      expect(status.json().supabase_configured).toBe(false);
    } finally {
      await built.shutdown();
    }
  });
});
