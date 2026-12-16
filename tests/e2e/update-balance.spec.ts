import { expect, test, type Page } from "@playwright/test";

/** A date in the browser's own time zone, the way the app writes it. */
function localDate(page: Page, daysFromToday: number) {
  return page.evaluate((days) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toLocaleDateString("en-CA");
  }, daysFromToday);
}

test("a balance can be updated later without losing the plan", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(`balance-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: /Create my workspace/ }).click();

  // A new plan starts on the balance date, not on the first bill's date.
  await page.getByRole("button", { name: /Add item/ }).click();
  const form = page.locator("form.item-form");
  await expect(form.getByLabel("Balance date")).toHaveValue(await localDate(page, 0));
  await form.getByLabel("Starting balance").fill("500");
  await form.getByLabel("Balance date").fill(await localDate(page, -20));
  await form.getByLabel("Name").fill("Rent");
  await form.getByLabel("Amount").fill("300");
  await form.getByLabel("Recurrence").selectOption("WEEKLY");
  await form.getByLabel("First date").fill(await localDate(page, 5));
  // A busy server is asked again instead of showing an error.
  let busy = 2;
  await page.route("**/projection?*", (route) =>
    busy-- > 0
      ? route.fulfill({ status: 503, json: { detail: "The service is busy." } })
      : route.continue(),
  );
  await form.getByRole("button", { name: "Save and project" }).click();
  const card = page.locator(".balance-card");
  await expect(card).toContainText("$500");
  await expect(card).toContainText("Update it to keep this accurate");
  await expect(page.getByText("The service is busy.")).toHaveCount(0);

  // Closing the form changes nothing.
  await card.getByRole("button", { name: "Update balance" }).click();
  const dialog = page.getByRole("dialog", { name: "Update balance" });
  await dialog.getByLabel("Current balance").fill("1");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(card).toContainText("$500");

  await card.getByRole("button", { name: "Update balance" }).click();
  await expect(dialog.getByLabel("Current balance")).toHaveValue("");
  await expect(dialog.getByLabel("Balance date")).toHaveValue(await localDate(page, 0));
  await dialog.getByLabel("Current balance").fill("-25.50");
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
