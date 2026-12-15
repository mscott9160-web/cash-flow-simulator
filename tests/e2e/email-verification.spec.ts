import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// The second API in playwright.config.ts, which requires a verified address.
const apiPort = Number(process.env.E2E_BACKEND_PORT ?? "8000");

test("a new account starts with an emailed link", async ({ page }) => {
  await page.route(`http://127.0.0.1:${apiPort}/**`, async (route) => {
    const url = route
      .request()
      .url()
      .replace(`:${apiPort}/`, `:${apiPort + 1}/`);
    await route.fulfill({ response: await route.fetch({ url }) });
  });
  const email = `verify-${crypto.randomUUID()}@example.com`;

  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: /Email me a link/ }).click();
  await expect(page.getByRole("status")).toContainText("Check your email");

  const readLink = () =>
    readFileSync(process.env.E2E_OUTBOX!, "utf-8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { to: string[]; text: string })
      .find((message) => message.to[0] === email)
      ?.text.match(/http\S+/)?.[0] ?? "";
  await expect.poll(readLink).toContain("/#signup=");

  await page.goto(readLink());
  await expect(page.getByRole("heading", { name: "Choose your password" })).toBeVisible();
  await expect(page.getByText(`This creates an account for ${email}.`)).toBeVisible();
  await page.getByRole("textbox", { name: "Password" }).fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("heading", { name: "Projection", exact: true })).toBeVisible();
  expect(page.url()).not.toContain("signup=");

  // Using the link again changes nothing.
  await page.goto(readLink());
  await page.getByRole("textbox", { name: "Password" }).fill("a-different-synthetic-password");
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("alert")).toContainText("already used");
});
