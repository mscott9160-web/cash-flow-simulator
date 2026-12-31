import { expect, test, type Page } from "@playwright/test";
import { localOnly, PASSWORD, signUp } from "./start";

const CONFIRM =
  "Sign out on every device? You'll need to sign in again everywhere, including here.";
const newEmail = () => `everywhere-${crypto.randomUUID()}@example.com`;
const signInHeading = (page: Page) => page.getByRole("heading", { name: "Welcome back" });
const setupHeading = (page: Page) =>
  page.getByRole("heading", { name: "What is in your account now?" });

async function signIn(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /Sign in to cashflow/ }).click();
  await expect(setupHeading(page)).toBeVisible();
}

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  return page.getByRole("button", { name: "Sign out everywhere" });
}

test("signing out everywhere ends this sign-in and every other one", async ({ page, browser }) => {
  const email = newEmail();
  await signUp(page, email);
  const other = await (await browser.newContext()).newPage();
  await signIn(other, email);

  // Cancelling the question changes nothing.
  const button = await openSettings(page);
  const asked: string[] = [];
  page.once("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });
  await button.click();
  expect(asked).toEqual([CONFIRM]);
  await expect(button).toBeFocused();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("cashflow-access-token"))).not.toBeNull();

  page.once("dialog", (dialog) => void dialog.accept());
  await button.click();
  await expect(signInHeading(page)).toBeVisible();
  await expect(page.locator(".auth-notice[role=status]")).toHaveText("Signed out on every device.");
  expect(await page.evaluate(() => localStorage.getItem("cashflow-access-token"))).toBeNull();

  // The message is shown only once.
  await page.reload();
  await expect(signInHeading(page)).toBeVisible();
  await expect(page.locator(".auth-notice")).toBeHidden();

  // The other browser finds out on its next request.
  await other.getByLabel("Balance").fill("1200.50");
  await other.getByRole("button", { name: "Save and continue" }).click();
  await expect(signInHeading(other)).toBeVisible();
  expect(await other.evaluate(() => localStorage.getItem("cashflow-access-token"))).toBeNull();

  // Signing in again works, and a normal sign-out after it shows no message.
  await signIn(page, email);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(signInHeading(page)).toBeVisible();
  await expect(page.locator(".auth-notice")).toBeHidden();
});

test("a failed sign-out everywhere keeps you signed in", async ({ page }) => {
  localOnly();
  await signUp(page, newEmail());
  await page.route("**/api/v1/users/me/sign-out-everywhere", (route) =>
    route.fulfill({ status: 500, body: "" }),
  );
  const button = await openSettings(page);
  page.once("dialog", (dialog) => void dialog.accept());
  await button.click();
  await expect(page.getByRole("alert")).toContainText("Could not sign out on every device");
  await expect(button).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem("cashflow-access-token"))).not.toBeNull();
});
