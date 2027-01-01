import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// The second API in playwright.config.ts, which only accepts invited addresses.
const apiPort = Number(process.env.E2E_BACKEND_PORT ?? "8000");

const emailsTo = (address: string) =>
  readFileSync(process.env.E2E_OUTBOX!, "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { to: string[]; text: string })
    .filter((message) => message.to[0] === address);

test.beforeEach(async ({ page }) => {
  await page.route(`http://127.0.0.1:${apiPort}/**`, async (route) => {
    const url = route
      .request()
      .url()
      .replace(`:${apiPort}/`, `:${apiPort + 1}/`);
    await route.fulfill({ response: await route.fetch({ url }) });
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await expect(page.getByText("Accounts are by invitation for now.")).toBeVisible();
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try with sample data" })).toHaveCount(0);
});

async function askForLink(page: Page, email: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: /Email me a link/ }).click();
  await expect(page.locator(".auth-notice[role=status]")).toContainText(
    "If that address was invited",
  );
}

test("an invited person starts with an emailed link", async ({ page }, testInfo) => {
  const email = `invited-${testInfo.retry}@example.com`;
  const stranger = `stranger-${testInfo.retry}@example.com`;
  // Asked first, so any email to the stranger would arrive before the invited one.
  await askForLink(page, stranger);
  await page.reload();
  await page.getByRole("tab", { name: "Create account" }).click();
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await askForLink(page, email);

  const readLink = () => emailsTo(email)[0]?.text.match(/http\S+/)?.[0] ?? "";
  await expect.poll(readLink).toContain("/#signup=");
  expect(emailsTo(stranger)).toEqual([]);

  await page.goto(readLink());
  await expect(page.getByRole("heading", { name: "Choose your password" })).toBeVisible();
  await expect(page.getByText(`This creates an account for ${email}.`)).toBeVisible();
  await page.getByRole("textbox", { name: "Password" }).fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("heading", { name: "Set up your plan", exact: true })).toBeVisible();
  expect(page.url()).not.toContain("signup=");

  // Using the link again changes nothing.
  await page.goto(readLink());
  await page.getByRole("textbox", { name: "Password" }).fill("a-different-synthetic-password");
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("alert")).toContainText("already used");
});
