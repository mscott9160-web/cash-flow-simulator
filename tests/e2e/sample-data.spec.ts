import { expect, test } from "@playwright/test";

test("a visitor can explore, fix, and reset the sample plan without an account", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "Try with sample data" }).click();

  const apply = page.getByRole("button", { name: "Apply recommendation" }).first();
  const undo = page.getByRole("button", { name: "Undo change" }).first();
  const applied = page.getByText(/Applied as a hypothetical schedule change for Car insurance/);
  const lowest = page.locator(".metric-card", { hasText: "Lowest projected" });

  await expect(
    page.getByText("Sample data: this income and these bills are made up."),
  ).toBeVisible();
  await expect(lowest).toContainText(/\d negative days/);
  await apply.click();
  await expect(applied).toBeVisible();
  await expect(lowest).toContainText("No negative days");

  // The copy survives a reload, and undo restores the problem.
  await page.reload();
  await expect(applied).toBeVisible();
  await undo.click();
  await expect(lowest).toContainText(/\d negative days/);

  // Starting over replaces a changed plan with a fresh one.
  await apply.click();
  await expect(applied).toBeVisible();
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(lowest).toContainText(/\d negative days/);
  await expect(applied).toBeHidden();

  // Leaving the sample must not mark the next visitor's workspace as sample data.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("cashflow-demo"))).toBeNull();
});
