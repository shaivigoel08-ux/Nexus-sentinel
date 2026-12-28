import { test, expect, type Page } from "@playwright/test";

const ANALYST_TOKEN = "phase7-e2e-analyst-token";

async function authenticateInUi(page: Page, token = ANALYST_TOKEN) {
  await page.getByRole("button", { name: /AUTH:/i }).click();
  await page.locator("#analyst-token-input").fill(token);
  await page.getByRole("button", { name: "Apply Session Token" }).click();
}

test.describe.serial("NEXUS SENTINEL Phase 7 Live Browser-to-Backend E2E", () => {
  test("Workflow A: Analyst auth gating (unauthenticated, invalid, valid)", async ({ page }) => {
    await page.goto("/threat-intel");
    await expect(page.getByText("Analyst Token Required")).toBeVisible();

    await authenticateInUi(page, "wrong-token");
    await expect(page.getByText("Analyst Token Required")).toBeVisible();

    await authenticateInUi(page, ANALYST_TOKEN);
    await expect(page.getByText("Indicator Repository")).toBeVisible();
  });

  test("Workflow B: Digital Twin live topology, policies, violations & reachability", async ({ page }) => {
    await page.goto("/network");
    await expect(page.getByText("Enterprise Digital Twin")).toBeVisible();
    await expect(page.getByText(/128 nodes/i)).toBeVisible();

    await page.getByRole("tab", { name: /Policies/i }).click();
    await expect(page.locator("table")).toBeVisible();

    await page.getByRole("tab", { name: /Reachability/i }).click();
    await page.getByPlaceholder(/Source node code/i).fill("NS-GW-001");
    await page.getByPlaceholder(/Destination code/i).fill("NS-DB-001");
    await page.getByRole("button", { name: /Trace Path/i }).click();
    await expect(page.getByText(/NS-GW-001 → NS-DB-001/i)).toBeVisible();
  });

  test("Workflow C: Synthetic Telemetry generation, persistence & error handling", async ({ page }) => {
    await page.goto("/telemetry");
    await expect(page.getByRole("heading", { name: /Telemetry Stream/i })).toBeVisible();
    await expect(page.getByText("Stored Events")).toBeVisible();

    // 1. Valid deterministic telemetry generation via UI -> POST /api/v1/telemetry/generate
    await page.locator("#scenario").selectOption("credential_storm");
    await page.locator("#count").fill("3");
    await page.locator("#seed").fill("77");
    await page.locator("#target").fill("NS-SRV-003");

    const [genResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/v1/telemetry/generate") && r.request().method() === "POST"),
      page.getByRole("button", { name: /Generate Telemetry/i }).click(),
    ]);
    expect(genResp.status()).toBe(200);
    const genBody = await genResp.json();
    expect(genBody.generated).toBe(3);
    expect(genBody.scenario).toBe("credential_storm");

    // Verify UI displays generated confirmation & persisted telemetry rows
    await expect(page.locator("tbody").getByText("credential_storm").first()).toBeVisible();

    // 2. Invalid target node code -> 422 error handling in UI
    await page.locator("#target").fill("NS-INVALID-999");
    const [errResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/v1/telemetry/generate") && r.request().method() === "POST"),
      page.getByRole("button", { name: /Generate Telemetry/i }).click(),
    ]);
    expect(errResp.status()).toBe(422);
    await expect(page.getByText(/Unknown node code: NS-INVALID-999/i)).toBeVisible();
  });

  test("Workflow D-H: IOC ingest -> Enrichment -> ML Pipeline -> Incident -> Simulated Response -> Audit", async ({ page }) => {
    await page.goto("/threat-intel");
    await authenticateInUi(page, ANALYST_TOKEN);
    await expect(page.getByText("Indicator Repository")).toBeVisible();

    // 1. Ingest IOC
    await page.getByRole("button", { name: /Ingest IOC/i }).click();
    await page.getByPlaceholder(/203\.0\.113\.42/i).fill("198.51.100.244");
    await page.getByRole("button", { name: /Ingest Indicator/i }).click();
    await expect(page.locator("tbody").getByText("198.51.100.244").first()).toBeVisible();

    // 2. Simulated enrichment
    await page.locator("tbody").getByText("198.51.100.244").first().click();
    await page.getByRole("button", { name: /Run Simulated Enrichment/i }).click();
    await expect(page.getByText("SIMULATED LOCAL ADAPTER")).toBeVisible();
    await page.getByRole("button", { name: "Close drawer" }).click();

    // 3. ML Explainability + Pipeline trigger creating Phase 5 Incident
    await page.getByRole("link", { name: /ML Explainability/i }).click();
    await expect(page.getByText("NodeTypeConditioned-Mahalanobis")).toBeVisible();
    await page.getByPlaceholder("198.51.100.250").fill("198.51.100.244");
    await page.getByRole("button", { name: /^Evaluate$/i }).click();
    await expect(page.getByText("Detection & Fallback Provenance")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Feature Attribution" })).toBeVisible();

    // 4. Incident Management lifecycle transition + note + deterministic assessment
    await page.getByRole("link", { name: /Incident Command/i }).click();
    const incCell = page.getByText(/P5-INC-/).first();
    await expect(incCell).toBeVisible();
    await incCell.click();
    await page.getByRole("button", { name: "→ TRIAGED" }).click();
    await page.getByRole("button", { name: "Transition to TRIAGED" }).click();
    await expect(page.getByRole("button", { name: "→ INVESTIGATING" })).toBeVisible();
    const noteInput = page.getByPlaceholder(/Add analyst investigation note/i);
    await noteInput.click();
    await noteInput.fill("E2E verified note");
    await expect(noteInput).toHaveValue("E2E verified note");
    await page.getByRole("button", { name: /Add Note/i }).click();
    await expect(page.getByText("E2E verified note")).toBeVisible();
    await page.getByRole("button", { name: /^Assess$/i }).click();
    await expect(page.getByText(/Deterministic/i).first()).toBeVisible();
    await page.getByRole("button", { name: "Close drawer" }).click();

    // 5. Defensive Response (SIMULATED ONLY) request -> approve -> rollback -> audit
    await page.getByRole("link", { name: "Defensive Response", exact: true }).click();
    await expect(page.getByText(/SIMULATED ONLY:/i)).toBeVisible();
    await page.getByRole("button", { name: /Request Simulated Action/i }).click();
    const incSelect = page.locator("form select").first();
    const firstOpt = await incSelect.locator("option").nth(1).getAttribute("value");
    if (firstOpt) await incSelect.selectOption(firstOpt);
    await page.getByPlaceholder(/NS-EPT-001/i).fill("NS-EPT-001");
    await page.getByRole("button", { name: /Queue Simulated Action/i }).click();

    await page.getByRole("button", { name: /^Approve$/i }).first().click();
    await page.getByRole("button", { name: "Confirm approve" }).click();
    await expect(page.locator("tbody").getByText("SIMULATED_EXECUTED").first()).toBeVisible();

    await page.getByRole("button", { name: /^Rollback$/i }).first().click();
    await page.getByRole("button", { name: "Confirm rollback" }).click();
    await expect(page.locator("tbody").getByText("ROLLED_BACK").first()).toBeVisible();

    await page.getByRole("tab", { name: /Audit Trail/i }).click();
    await expect(page.locator("table")).toBeVisible();
  });
});
