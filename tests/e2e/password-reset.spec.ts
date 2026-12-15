import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test("a forgotten password can be reset once, and it signs out other devices", async ({
  page,
  browser,
}) => {
  const email = `reset-${crypto.randomUUID()}@example.com`;
  const oldPassword = "correct-horse-battery-staple";
  const newPassword = "a-different-synthetic-password";
  const projection = { name: "Projection", exact: true };

  // This page is the other device. It stays signed in with the old password.
  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(oldPassword);
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("heading", projection)).toBeVisible();

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto("/");
  await visitor.getByRole("button", { name: "Forgot your password?" }).click();
  await visitor.getByLabel("Email address").fill(email);
  await visitor.getByRole("button", { name: /Email me a link/ }).click();
  await expect(visitor.getByRole("status")).toContainText("If that address has an account");

  const readLink = () => {
    const sent = readFileSync(process.env.E2E_OUTBOX!, "utf-8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { to: string[]; text: string });
    return sent.find((message) => message.to[0] === email)?.text.match(/http\S+/)?.[0] ?? "";
  };
  await expect.poll(readLink).toContain("/#reset=");
  const link = readLink();

  // The tab already shows the app, so only the hash changes.
  await visitor.goto(link);
  await expect(visitor.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  expect(visitor.url()).not.toContain("reset=");
  await visitor.getByLabel("New password", { exact: true }).fill(newPassword);
  await visitor.getByRole("button", { name: /Save new password/ }).click();
  await expect(visitor.getByRole("status")).toContainText("Password changed");

  await visitor.getByLabel("Email address").fill(email);
  await visitor.getByLabel("Password").fill(oldPassword);
  await visitor.getByRole("button", { name: /Sign in to cashflow/ }).click();
  await expect(visitor.getByRole("alert")).toContainText("Invalid email or password");
  await visitor.getByLabel("Password").fill(newPassword);
  await visitor.getByRole("button", { name: /Sign in to cashflow/ }).click();
  await expect(visitor.getByRole("heading", projection)).toBeVisible();

  // The link works once, even while signed in.
  await visitor.goto(link);
  await visitor.getByLabel("New password", { exact: true }).fill("a-third-synthetic-password");
  await visitor.getByRole("button", { name: /Save new password/ }).click();
  await expect(visitor.getByRole("alert")).toContainText("already used");

  // The other device is signed out the next time it contacts the server.
  await page.getByRole("button", { name: /Add item/ }).click();
  const itemForm = page.locator("form.item-form");
  await itemForm.getByLabel("Starting balance").fill("50");
  await itemForm.getByLabel("Name").fill("Card payment");
  await itemForm.getByLabel("Amount").fill("100");
  await itemForm.getByRole("button", { name: /Save/ }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});
