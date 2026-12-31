import { expect, test, type Page } from "@playwright/test";

type Entry = { name: string; amount: string; often?: string; date: string };

export const PASSWORD = "correct-horse-battery-staple";

/**
 * Skips the test in the hosted run, which makes every account from one address and so keeps
 * its sign-ups few. Use it first in a test that signs up only to check a feature, when the
 * hosted setup does not change the result. Local and CI runs still run the test.
 */
export function localOnly() {
  test.skip(Boolean(process.env.STAGING_WEB_URL), "Signs up; covered by the local run");
}

/** Creates an account. It has no plan yet, so setup opens. */
export async function signUp(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("heading", { name: "What is in your account now?" })).toBeVisible();
}

/** Goes through setup once. Anything not given is skipped. */
export async function startPlan(page: Page, balance: string, pay?: Entry, bill?: Entry) {
  await page.getByLabel("Balance").fill(balance);
  await page.getByRole("button", { name: "Save and continue" }).click();
  for (const [step, entry] of [
    ["When do you get paid next?", pay],
    ["What bills are coming up?", bill],
  ] as const) {
    await expect(page.getByRole("heading", { name: step })).toBeVisible();
    if (entry) {
      await page.getByLabel("Name").fill(entry.name);
      await page.getByLabel("Amount").fill(entry.amount);
      await page.getByLabel("How often").selectOption(entry.often ?? "ONCE");
      await page.getByLabel(/^Next/).fill(entry.date);
    }
    await page.getByRole("button", { name: entry ? "Continue" : "Skip for now" }).click();
  }
  await expect(page.getByRole("heading", { name: /usual week/ })).toBeVisible();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
}
