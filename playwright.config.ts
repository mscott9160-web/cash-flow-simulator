import { defineConfig, devices } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const databasePath = path.join(os.tmpdir(), `cash-flow-simulator-e2e-${process.pid}.sqlite`);
// The password reset test reads the emailed link from here.
if (!process.env.E2E_OUTBOX) {
  // Windows reuses process numbers, so an earlier run may have left files with these names.
  rmSync(databasePath, { force: true });
  process.env.E2E_OUTBOX = path.join(os.tmpdir(), `cash-flow-simulator-e2e-${process.pid}.outbox`);
  writeFileSync(process.env.E2E_OUTBOX, ""); // A test can look before the first email creates it.
}
const backendPort = process.env.E2E_BACKEND_PORT ?? "8000";
const frontendPort = process.env.E2E_FRONTEND_PORT ?? "5173";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${frontendPort}`,
    // Local runs have no retries, so keep the recording of a failure.
    trace: process.env.CI ? "on-first-retry" : "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: `python -m uvicorn backend.api:app --host 127.0.0.1 --port ${backendPort} --no-access-log --ws none`,
      url: `http://127.0.0.1:${backendPort}/ready`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_PATH: databasePath,
        CORS_ORIGINS: `http://127.0.0.1:${frontendPort}`,
        WEB_URL: `http://127.0.0.1:${frontendPort}`,
        EMAIL_OUTBOX: process.env.E2E_OUTBOX,
        // The tests sign up more than 10 times in 15 minutes, and CI retries add more.
        // The backend tests cover the limit. The second API keeps the production limit.
        AUTH_RATE_LIMIT_MAX_ATTEMPTS: "100",
      },
    },
    {
      // A second API set up like production. email-verification.spec.ts sends its requests here.
      command: `python -m uvicorn backend.api:app --host 127.0.0.1 --port ${Number(backendPort) + 1} --no-access-log --ws none`,
      url: `http://127.0.0.1:${Number(backendPort) + 1}/ready`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_PATH: `${databasePath}.verify`,
        CORS_ORIGINS: `http://127.0.0.1:${frontendPort}`,
        WEB_URL: `http://127.0.0.1:${frontendPort}`,
        EMAIL_OUTBOX: process.env.E2E_OUTBOX,
        VERIFY_EMAIL: "true",
        SIGN_UP: "invited",
        // One for each attempt, because an attempt can use up its address.
        INVITED_EMAILS: "invited-0@example.com, invited-1@example.com, invited-2@example.com",
        SAMPLE_DATA: "false",
      },
    },
    {
      command: `npm run dev -- --host 127.0.0.1 --port ${frontendPort}`,
      url: `http://127.0.0.1:${frontendPort}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VITE_API_URL: `http://127.0.0.1:${backendPort}`,
      },
    },
  ],
});
