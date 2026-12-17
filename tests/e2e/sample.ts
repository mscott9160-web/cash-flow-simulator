import { expect, test, type Page } from "@playwright/test";

/** One sample plan for all tests in a file, because the server limits how many one network can create. */
export function shareSample() {
  let session: [string, string][] = [];

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await page.goto("/");
    await page.getByRole("button", { name: "Try with sample data" }).click();
    await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
    session = await page.evaluate(() => Object.entries(localStorage));
    await page.close();
  });

  // Straight to the API, because opening the plan again counts toward the server's limit on calculations.
  test.afterAll(async ({ request }) => {
    const token = new Map(session).get("cashflow-access-token");
    const deleted = await request.delete(
      `http://127.0.0.1:${process.env.E2E_BACKEND_PORT ?? "8000"}/api/v1/users/me`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(deleted.status()).toBe(204);
  });

  async function openSample(page: Page) {
    await page.goto("/");
    await page.evaluate((saved) => {
      for (const [key, value] of saved) localStorage.setItem(key, value);
    }, session);
    await page.reload();
    await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
  }
  return openSample;
}
