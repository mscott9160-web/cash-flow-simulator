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
// A production build with the hosted site's headers. security-headers.spec.ts opens it.
process.env.E2E_PREVIEW_PORT ??= String(Number(frontendPort) + 1);
const previewPort = process.env.E2E_PREVIEW_PORT;
const previewDir = "node_modules/.tmp/e2e-preview";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  // Screenshot baselines (visual.spec.ts). CI never writes a missing one, so a retry cannot
  // compare a picture with itself. New baselines come from the CI workflow's update-baselines run.
  updateSnapshots: process.env.CI ? "none" : "missing",
  expect: {
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      // Strict on purpose. A pixel counts as changed when its color moves by 2% or more, and at
      // most 25 changed pixels pass. One changed digit in a $ amount is about 70 pixels, so it
      // fails, as do a new accent color, darker muted text, a border color, rounder buttons and a
      // bolder heading. Runs on the same CI image give identical pictures, so this does not flake.
      threshold: 0.02,
      maxDiffPixels: 25,
    },
  },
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
        CORS_ORIGINS: `http://127.0.0.1:${frontendPort},http://127.0.0.1:${previewPort}`,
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
    {
      // Built apart from dist, so it never mixes with `npm run build`.
      command: `npx vite build --outDir ${previewDir} --logLevel warn && npx vite preview --outDir ${previewDir} --host 127.0.0.1 --port ${previewPort} --strictPort`,
      url: `http://127.0.0.1:${previewPort}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VITE_API_URL: `http://127.0.0.1:${backendPort}`,
      },
    },
  ],
});
