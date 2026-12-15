import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const oldPassword = "correct-horse-battery-staple";
const newPassword = "a-different-synthetic-password";

const newEmail = () => `reset-${crypto.randomUUID()}@example.com`;
const projection = (page: Page) => page.getByRole("heading", { name: "Projection", exact: true });

async function register(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(oldPassword);
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(projection(page)).toBeVisible();
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign in to cashflow/ }).click();
}

async function addBill(page: Page) {
  await page.getByRole("button", { name: /Add item/ }).click();
  const form = page.locator("form.item-form");
  await form.getByLabel("Starting balance").fill("50");
  await form.getByLabel("Name").fill("Private bill");
  await form.getByLabel("Amount").fill("100");
  await form.getByRole("button", { name: /Save/ }).click();
}

async function requestLink(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: /Email me a link/ }).click();
  await expect(page.getByRole("status")).toContainText("If that address has an account");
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
  await expect(visitor.getByRole("status")).toContainText("Password changed");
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
  await addBill(page);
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
  await addBill(page);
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
  await expect(page.getByRole("status")).toContainText("Password changed");
});
