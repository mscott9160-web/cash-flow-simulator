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

  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    await openSample(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    page.once("dialog", (confirm) => void confirm.accept());
    await page.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await page.close();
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
