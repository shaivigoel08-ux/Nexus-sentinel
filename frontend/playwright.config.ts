import { defineConfig } from "@playwright/test";
import path from "path";

const ROOT = path.resolve(__dirname, "..");
const BACKEND_DIR = path.join(ROOT, "backend");

function resolvePlaywrightDatabaseUrl(): string {
  const explicit = process.env.PLAYWRIGHT_DATABASE_URL?.trim();
  if (explicit) {
    if (!explicit.startsWith("sqlite:///")) {
      throw new Error(
        `PLAYWRIGHT_DATABASE_URL must be an isolated local sqlite:/// URL; refused non-SQLite scheme.`,
      );
    }
    const dbTarget = explicit.slice("sqlite:///".length);
    if (!dbTarget || dbTarget.includes(":memory:") || dbTarget.toLowerCase().includes("neon.tech")) {
      throw new Error("PLAYWRIGHT_DATABASE_URL must point to an isolated local SQLite file.");
    }
    return explicit;
  }
  if (!process.env.__PLAYWRIGHT_ISOLATED_DB_URL) {
    const uniqueSuffix = `${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    process.env.__PLAYWRIGHT_ISOLATED_DB_URL = `sqlite:///./tmp_phase7_e2e_${uniqueSuffix}.db`;
  }
  return process.env.__PLAYWRIGHT_ISOLATED_DB_URL;
}

const PLAYWRIGHT_DATABASE_URL = resolvePlaywrightDatabaseUrl();

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:3011",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "python -m uvicorn app.main:app --host 127.0.0.1 --port 8011",
      cwd: BACKEND_DIR,
      url: "http://127.0.0.1:8011/health",
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ENVIRONMENT: "development",
        DATABASE_URL: PLAYWRIGHT_DATABASE_URL,
        ALLOW_SQLITE_FALLBACK: "true",
        ANALYST_API_KEY: "phase7-e2e-analyst-token",
        FRONTEND_URL: "http://127.0.0.1:3011",
        FRONTEND_ORIGINS: "http://127.0.0.1:3011,http://localhost:3011",
      },
    },
    {
      command: "npx next dev -H 127.0.0.1 -p 3011",
      cwd: __dirname,
      url: "http://127.0.0.1:3011",
      reuseExistingServer: false,
      timeout: 90_000,
      env: {
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:8011/api/v1",
        NEXT_PUBLIC_WS_URL: "ws://127.0.0.1:8011/ws",
      },
    },
  ],
});
