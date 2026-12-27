import { test, expect } from "@playwright/test";

const ANALYST_TOKEN = "phase7-e2e-analyst-token";
const API_BASE = "http://127.0.0.1:8011/api/v1";

test.describe("NEXUS SENTINEL Phase 8 Integrated Campaign-to-Response E2E", () => {
  test("Campaign -> Phase 8 Orchestrator -> Idempotency -> Phase 5 Incident -> UI Verification", async ({
    page,
    request,
  }) => {
    const headers = { "X-Analyst-Token": ANALYST_TOKEN };

    // 1. Verify unauthenticated Phase 8 endpoint rejects with 403
    const unauth = await request.get(`${API_BASE}/phase8/records`);
    expect(unauth.status()).toBe(403);

    // 2. Ingest IOC for deterministic correlation
    const iocResp = await request.post(`${API_BASE}/threat-intel/indicators`, {
      headers,
      data: { ioc_type: "ipv4", value: "203.0.113.88", confidence: 0.9, source_name: "p8-e2e-feed" },
    });
    expect([200, 201]).toContain(iocResp.status());

    // 3. Generate a Phase 3 multi-stage campaign
    const campResp = await request.post(`${API_BASE}/telemetry/campaigns/generate`, {
      headers,
      data: { scenario_id: "credential_campaign", seed: 8801, max_events: 4 },
    });
    expect(campResp.status()).toBe(200);
    const campBody = await campResp.json();
    expect(campBody.campaign_uid).toBeTruthy();

    // 4. Process campaign through Phase 8 integration orchestrator
    const procResp = await request.post(`${API_BASE}/phase8/campaigns/${campBody.campaign_uid}/process`, {
      headers,
      data: { processing_scope: "p8-e2e", limit: 4, destination_ip: "203.0.113.88" },
    });
    expect(procResp.status()).toBe(200);
    const procBody = await procResp.json();
    expect(procBody.completed_count).toBeGreaterThan(0);

    // 5. Verify idempotency on repeat submission
    const dupResp = await request.post(`${API_BASE}/phase8/campaigns/${campBody.campaign_uid}/process`, {
      headers,
      data: { processing_scope: "p8-e2e", limit: 4, destination_ip: "203.0.113.88" },
    });
    expect(dupResp.status()).toBe(200);
    const dupBody = await dupResp.json();
    expect(dupBody.duplicate_count).toBe(procBody.completed_count);

    // 6. Verify incident is visible in Incident Command UI
    await page.goto("/incidents");
    await page.getByRole("button", { name: /AUTH:/i }).click();
    await page.locator("#analyst-token-input").fill(ANALYST_TOKEN);
    await page.getByRole("button", { name: "Apply Session Token" }).click();
    await expect(page.getByText(/P5-INC-/).first()).toBeVisible();
  });
});
