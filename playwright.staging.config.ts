import { defineConfig, devices } from "@playwright/test";

const stagingWebUrl = process.env.STAGING_WEB_URL;
if (!stagingWebUrl) throw new Error("STAGING_WEB_URL is required for staging E2E runs.");

try {
  new URL(stagingWebUrl);
} catch {
  throw new Error("STAGING_WEB_URL must be an absolute URL.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  // These need the local email file, which hosted environments do not have. The screenshot
  // baselines belong to the local build, which the hosted site can be behind.
  testIgnore: ["**/password-reset.spec.ts", "**/email-verification.spec.ts", "**/visual.spec.ts"],
  fullyParallel: false,
  forbidOnly: true,
  retries: process.env.CI ? 2 : 0,
  // The longest test makes dozens of requests, which a slow connection can stretch past the default 30 seconds.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? "github" : "list",
  globalSetup: "./tests/e2e/staging-setup.ts",
  use: {
    baseURL: stagingWebUrl,
    // The trace holds request headers, so CI keeps it on the runner and uploads only a summary of it.
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
});
