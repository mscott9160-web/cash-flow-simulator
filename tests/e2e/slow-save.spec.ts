import { expect, test, type Page } from "@playwright/test";
import { localOnly, signUp, startPlan } from "./start";

const SLOW = "This is taking longer than usual. Keep this page open and do not press again.";

/** Holds every request to the address until the returned function is called. */
async function hold(page: Page, url: string, method: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    await released;
    await route.continue();
  });
  return release;
}

/** Marks the focused element, so a later check can tell whether the focus moved. */
const markFocus = (page: Page) =>
  page.evaluate(() => document.activeElement?.setAttribute("data-had-focus", ""));
const focusStayed = (page: Page) =>
  page.evaluate(() => document.activeElement?.hasAttribute("data-had-focus") ?? false);

test("a slow save is explained once after 10 seconds, without moving the focus", async ({
  page,
}) => {
  localOnly();
  await page.clock.install();
  await signUp(page, `slow-${crypto.randomUUID()}@example.com`);
  await startPlan(page, "800", undefined, {
    name: "Rent",
    amount: "300",
    often: "MONTHLY",
    date: "2030-01-05",
  });
  const message = page.getByText(SLOW);

  // A save in a form: the form says it, just above its button.
  const releaseSave = await hold(page, "**/api/v1/accounts/*", "PUT");
  await page.getByRole("button", { name: "Update balance" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Update balance" });
  await dialog.getByLabel("Current balance").fill("650");
  await dialog.getByLabel("Yes, or nothing was due").check();
  await dialog.getByRole("button", { name: "Save balance" }).click();
  await expect(dialog.getByRole("button", { name: "Saving…" })).toBeDisabled();
  // The browser may move focus off the disabled button at its next update, so let that pass first.
  await page.clock.fastForward(9_000);
  // That update runs on the real clock, which the fake one does not move.
  await page.waitForTimeout(100);
  await markFocus(page);
  await expect(message).toHaveCount(0);
  // The place for it is already there, so a screen reader reads it when it appears.
  await expect(dialog.locator(".slow-save[role=status]")).toBeEmpty();
  await page.clock.fastForward(1_500);
  await expect(message).toHaveCount(1);
  await expect(dialog.locator(".slow-save[role=status]")).toHaveText(SLOW);
  // Just above the save button.
  await expect(dialog.locator(".slow-save + .form-submit")).toHaveCount(1);
  expect(await focusStayed(page)).toBe(true);

  // A slow read after the save says nothing.
  const releaseRead = await hold(page, "**/projection?*", "GET");
  releaseSave();
  await expect(dialog).toBeHidden();
  await expect(message).toHaveCount(0);
  await page.clock.fastForward(15_000);
  await expect(message).toHaveCount(0);
  releaseRead();
  await expect(page.locator(".balance-card")).toContainText("$650");
  await page.unrouteAll({ behavior: "wait" });

  // A change outside a form: once, near the bottom of the page.
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  const releasePause = await hold(page, "**/enabled", "PATCH");
  await page.getByRole("button", { name: "Pause Rent" }).click();
  await expect(page.getByRole("button", { name: "Pause Rent" })).toBeDisabled();
  await page.clock.fastForward(9_000);
  // That update runs on the real clock, which the fake one does not move.
  await page.waitForTimeout(100);
  await markFocus(page);
  await page.clock.fastForward(1_500);
  await expect(message).toHaveCount(1);
  await expect(page.locator(".slow-save.on-page")).toHaveText(SLOW);
  expect(await focusStayed(page)).toBe(true);
  // A dialog opened meanwhile sits over the page, so it says it instead.
  await page.getByRole("button", { name: "Projection", exact: true }).click();
  await page.getByRole("button", { name: "What if I buy this?" }).click();
  const whatIf = page.getByRole("dialog", { name: "What if I buy this?" });
  await expect(message).toHaveCount(1);
  await expect(whatIf.locator(".slow-save[role=status]")).toHaveText(SLOW);
  await expect(page.locator(".slow-save.on-page")).toBeEmpty();
  await page.keyboard.press("Escape");
  await expect(whatIf).toBeHidden();
  await expect(message).toHaveCount(1);
  await expect(page.locator(".slow-save.on-page")).toHaveText(SLOW);
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  releasePause();
  await expect(page.getByRole("button", { name: "Resume Rent" })).toBeVisible();
  await expect(message).toHaveCount(0);
  await expect(page.locator(".slow-save.on-page")).toBeEmpty();
});
