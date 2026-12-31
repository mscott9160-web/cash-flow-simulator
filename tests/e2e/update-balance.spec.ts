import { expect, test, type Page } from "@playwright/test";
import { localOnly, signUp, startPlan } from "./start";

/** A date in the browser's own time zone, the way the app writes it. */
function localDate(page: Page, daysFromToday: number) {
  return page.evaluate((days) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toLocaleDateString("en-CA");
  }, daysFromToday);
}

test("a balance can be updated later without losing the plan", async ({ page }) => {
  localOnly();
  await signUp(page, `balance-${crypto.randomUUID()}@example.com`);
  await startPlan(page, "500", undefined, {
    name: "Rent",
    amount: "300",
    often: "WEEKLY",
    date: await localDate(page, 5),
  });

  // When the balance is saved but its plan cannot be loaded, the page says so.
  let loads = 0;
  await page.route("**/overrides", (route) => {
    loads += 1;
    return route.abort();
  });
  await page.getByRole("button", { name: "Update balance" }).click();
  const dialog = page.getByRole("dialog", { name: "Update balance" });
  await dialog.getByLabel("Current balance").fill("500");
  await dialog.getByLabel("Balance date").fill(await localDate(page, -20));
  await dialog.getByLabel("Yes, or nothing was due").check();
  await dialog.getByRole("button", { name: "Save balance" }).click();
  const saved = page.getByText(/Your balance was saved, but the new projection/);
  await expect(saved).toBeVisible();
  await page.waitForTimeout(500); // A second load would replace the message.
  await expect(saved).toBeVisible();
  expect(loads).toBe(1);
  await page.unroute("**/overrides");
  // A busy server is asked again instead of showing an error.
  let busy = 2;
  await page.route("**/projection?*", (route) =>
    busy-- > 0
      ? route.fulfill({ status: 503, json: { detail: "The service is busy." } })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Retry loading account data" }).click();
  const card = page.locator(".balance-card");
  await expect(card).toContainText("$500");
  await expect(card).toContainText("Update it to keep this accurate");
  await expect(page.getByText("The service is busy.")).toHaveCount(0);

  // Closing the form changes nothing.
  await card.getByRole("button", { name: "Update balance" }).click();
  await dialog.getByLabel("Current balance").fill("1");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(card).toContainText("$500");

  // The keyboard stays inside the form, and Escape closes it and returns to the button.
  const open = card.getByRole("button", { name: "Update balance" });
  await open.press("Enter");
  await expect(dialog.getByLabel("Current balance")).toBeFocused();
  for (let press = 0; press < 12; press += 1) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body || !!document.activeElement?.closest("dialog"),
      ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  await open.click();
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  // It stays open while saving, so a late failure is still seen.
  await page.route("**/api/v1/accounts/*", async (route) => {
    // The plan is loaded again after a failed save. Failing that too would leave a page error.
    if (route.request().method() === "GET") return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fulfill({ status: 500, json: { detail: "Synthetic failure" } });
  });
  await open.click();
  await dialog.getByLabel("Current balance").fill("1");
  await dialog.getByLabel("No, or only some").check();
  await dialog.getByRole("button", { name: "Save balance" }).click();
  for (let press = 0; press < 4; press += 1) await page.keyboard.press("Escape");
  await expect(dialog.getByRole("alert")).toContainText("Synthetic failure");
  expect(await dialog.evaluate((element) => element.matches(":modal"))).toBe(true);
  await page.unroute("**/api/v1/accounts/*");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // A refused balance is explained in the form only.
  await open.click();
  await dialog.getByLabel("Current balance").fill("999999999999999");
  await dialog.getByLabel("No, or only some").check();
  await dialog.getByRole("button", { name: "Save balance" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Starting balance");
  await page.keyboard.press("Escape");
  await expect(page.locator(".error-notice")).toHaveCount(0);

  await card.getByRole("button", { name: "Update balance" }).click();
  await expect(dialog.getByLabel("Current balance")).toHaveValue("");
  await expect(dialog.getByLabel("Balance date")).toHaveValue(await localDate(page, 0));
  await dialog.getByLabel("Current balance").fill("-25.50");
  await dialog.getByLabel("No, or only some").check();
  await dialog.getByRole("button", { name: "Save balance" }).click();
  await expect(dialog).toBeHidden();
  await expect(card).toContainText("-$25.50");
  await expect(card).toContainText("Balance updated");
  await expect(card).not.toContainText("Update it to keep this accurate");

  await page.reload();
  await expect(card).toContainText("-$25.50");
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit Rent" })).toBeVisible();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  page.once("dialog", (confirm) => void confirm.accept());
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});
