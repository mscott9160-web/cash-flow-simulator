import { expect, test, type Page } from "@playwright/test";

/*
 * The hosted suite (playwright.staging.config.ts) must stay within 10 sample plans per 15 minutes,
 * because the server limits how many one network can create: POST /api/v1/auth/demo, sent by
 * "Try with sample data" and "Start over". It makes 8 now, so one retry still fits:
 * - sample-data.spec.ts: 4 (two in the first test, one in each of two others)
 * - one each from shareSample() in high-contrast, layout, safe-to-spend and themes
 * Before adding another, share a plan that is already made, or use sharePlan() with an account.
 */

/** One plan for all tests in a file, made once by `create`, which ends with the plan open. */
export function sharePlan(create: (page: Page) => Promise<void>) {
  let session: [string, string][] = [];

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await create(page);
    await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
    session = await page.evaluate(() => Object.entries(localStorage));
    await page.close();
  });

  // Straight to the API, because opening the plan again counts toward the server's limit on calculations.
  test.afterAll(async ({ request }) => {
    const token = new Map(session).get("cashflow-access-token");
    const api =
      process.env.STAGING_API_URL ?? `http://127.0.0.1:${process.env.E2E_BACKEND_PORT ?? "8000"}`;
    const deleted = await request.delete(new URL("/api/v1/users/me", api).href, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(deleted.status()).toBe(204);
  });

  async function openPlan(page: Page) {
    await page.goto("/");
    await page.evaluate((saved) => {
      for (const [key, value] of saved) localStorage.setItem(key, value);
    }, session);
    await page.reload();
    await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
  }
  return openPlan;
}

/** One sample plan for all tests in a file. Each call counts toward the limit above. */
export function shareSample() {
  return sharePlan(async (page) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Try with sample data" }).click();
  });
}
