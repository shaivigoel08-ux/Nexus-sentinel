import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { resetAuthRateLimits } from "../src/routes/auth.js";

describe("Operator Authorization backend routes", () => {
  beforeEach(() => {
    resetAuthRateLimits();
  });

  it("enforces ANALYST_API_KEY using constant-time verification and never leaks secrets", async () => {
    const built = buildApp({ databasePath: ":memory:", analystApiKey: "OMEGA-7741-TEST" });
    try {
      const status = await built.app.inject({ method: "GET", url: "/api/v1/auth/status" });
      expect(status.statusCode).toBe(200);
      expect(status.json().auth_required).toBe(true);
      expect(status.body).not.toContain("OMEGA-7741-TEST");

      const denied = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/verify",
        payload: { operator_name: "Commander", access_code: "WRONG-CODE" },
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.body).not.toContain("OMEGA-7741-TEST");
      expect(denied.body).not.toContain("WRONG-CODE");

      const ok = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/verify",
        payload: { operator_name: "Commander", access_code: "OMEGA-7741-TEST" },
      });
      expect(ok.statusCode).toBe(200);
      const body = ok.json();
      expect(body.verified).toBe(true);
      expect(body.operator).toBe("Commander");
      expect(body.mode).toBe("token_required");
      expect(body.clearance).toBe("AUTHORIZED_ANALYST");
      expect(ok.body).not.toContain("OMEGA-7741-TEST");
    } finally {
      await built.shutdown();
    }
  });

  it("reports local_sandbox mode honestly when ANALYST_API_KEY is unset", async () => {
    const built = buildApp({ databasePath: ":memory:", analystApiKey: "" });
    try {
      const res = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/verify",
        payload: { operator_name: "Operator One", access_code: "" },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().mode).toBe("local_sandbox");
      expect(res.json().clearance).toBe("SANDBOX_ANALYST");
    } finally {
      await built.shutdown();
    }
  });

  it("enforces OPERATOR_ID when configured alongside ANALYST_API_KEY", async () => {
    const built = buildApp({
      databasePath: ":memory:",
      operatorId: "unit-operator",
      analystApiKey: "unit-secret",
    });
    try {
      const wrongOp = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/verify",
        payload: { operator_name: "someone-else", access_code: "unit-secret" },
      });
      expect(wrongOp.statusCode).toBe(403);

      const ok = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/verify",
        payload: { operator_name: "UNIT-OPERATOR", access_code: "unit-secret" },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().verified).toBe(true);
    } finally {
      await built.shutdown();
    }
  });

  it("rate limits excessive verification attempts per IP", async () => {
    const built = buildApp({ databasePath: ":memory:", analystApiKey: "STRICT-SECRET" });
    try {
      for (let i = 0; i < 10; i += 1) {
        const r = await built.app.inject({
          method: "POST",
          url: "/api/v1/auth/verify",
          payload: { operator_name: "Probe", access_code: "nope" },
        });
        expect(r.statusCode).toBe(403);
      }
      const blocked = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/verify",
        payload: { operator_name: "Probe", access_code: "nope" },
      });
      expect(blocked.statusCode).toBe(429);
    } finally {
      await built.shutdown();
    }
  });
});
