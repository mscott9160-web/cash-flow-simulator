import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { PASSWORD as oldPassword, signUp as register, startPlan } from "./start";

const newPassword = "a-different-synthetic-password";

const newEmail = () => `reset-${crypto.randomUUID()}@example.com`;
// A new account has no plan yet, so it opens on setup.
const projection = (page: Page) =>
  page.getByRole("heading", { name: "Set up your plan", exact: true });

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign in to cashflow/ }).click();
}

const bill = { name: "Private bill", amount: "100", date: "2030-01-01" };

async function requestLink(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: /Email me a link/ }).click();
  await expect(page.locator(".auth-notice[role=status]")).toContainText(
    "If that address has an account",
  );
  const readLink = () => {
    const sent = readFileSync(process.env.E2E_OUTBOX!, "utf-8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { to: string[]; text: string });
    return sent.find((message) => message.to[0] === email)?.text.match(/http\S+/)?.[0] ?? "";
  };
  await expect.poll(readLink).toContain("/#reset=");
  return readLink();
}

async function chooseNewPassword(page: Page, password = newPassword) {
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /Save new password/ }).click();
}

test("a forgotten password can be reset once, and it signs out other devices", async ({
  page,
  browser,
}) => {
  const email = newEmail();
  await register(page, email); // This page is the other device. It stays signed in.

  const visitor = await (await browser.newContext()).newPage();
  const link = await requestLink(visitor, email);
  await visitor.goto(link); // The tab already shows the app, so only the hash changes.
  await chooseNewPassword(visitor);
  await expect(visitor.locator(".auth-notice[role=status]")).toContainText("Password changed");
  expect(visitor.url()).not.toContain("reset=");

  await signIn(visitor, email, oldPassword);
  await expect(visitor.getByRole("alert")).toContainText("Invalid email or password");
  await signIn(visitor, email, newPassword);
  await expect(projection(visitor)).toBeVisible();

  // The link works once. Trying it again leaves the current sign-in alone.
  await visitor.goto(link);
  await chooseNewPassword(visitor, "a-third-synthetic-password");
  await expect(visitor.getByRole("alert")).toContainText("already used");
  await visitor.getByRole("button", { name: "Back to sign in" }).click();
  await expect(projection(visitor)).toBeVisible();

  // The other device returns to the sign-in screen the next time it contacts the server.
  await page.getByLabel("Balance").fill("50");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("resetting on a shared browser never shows the previous person's plan", async ({
  page,
  browser,
}) => {
  const email = newEmail();
  const owner = await (await browser.newContext()).newPage();
  await register(owner, email);
  const visitor = await (await browser.newContext()).newPage();
  const link = await requestLink(visitor, email);

  await register(page, newEmail());
  await startPlan(page, "50", undefined, bill);
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await expect(page.getByText("Private bill").first()).toBeVisible();
  await page.goto(link);
  await chooseNewPassword(page);
  await signIn(page, email, newPassword);
  await expect(projection(page)).toBeVisible();
  await expect(page.getByText("Private bill")).toHaveCount(0);
});

test("an expired sign-in does not discard a reset link", async ({ page, browser }) => {
  const email = newEmail();
  const owner = await (await browser.newContext()).newPage();
  await register(owner, email);
  const visitor = await (await browser.newContext()).newPage();
  const link = await requestLink(visitor, email);

  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("cashflow-access-token", "expired");
    localStorage.setItem("cashflow-account-id", "1");
  });
  await page.goto("about:blank");
  await page.goto(link);
  await page.waitForLoadState("networkidle");
  await chooseNewPassword(page);
  await expect(page.locator(".auth-notice[role=status]")).toContainText("Password changed");
});
