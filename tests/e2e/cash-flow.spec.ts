import { expect, test } from "@playwright/test";

test("registers, saves a scenario, and exposes saved item controls", async ({ page }) => {
  const email = `e2e-${Date.now()}-${crypto.randomUUID()}@example.com`;
  const password = "correct-horse-battery-staple";

  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.clock.setFixedTime(new Date(2026, 7, 24, 12)); // The plan below starts that day.
  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Create my workspace/ }).click();

  await expect(page.getByRole("heading", { name: "Projection", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Keep your account in your hands", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("tab", { name: "Sign in" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign in to cashflow/ }).click();
  await expect(page.getByRole("heading", { name: "Projection", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Add item/ }).click();

  const itemForm = page.locator("form.item-form");
  await expect(itemForm.getByRole("heading", { name: "Start your account" })).toBeVisible();
  await itemForm.getByLabel("Starting balance").fill("50");
  await itemForm.getByLabel("Balance date").fill("2026-08-24");
  await itemForm.getByLabel("Name").fill("Card payment");
  await itemForm.getByLabel("Amount").fill("100");
  await itemForm.getByLabel("First date").fill("2026-08-24");
  await itemForm.getByRole("radio", { name: /between two days/ }).check();
  await itemForm.getByLabel("Earliest day").fill("24");
  await itemForm.getByLabel("Latest day").fill("28");
  // A refused first item says why, also after the new plan has loaded.
  await itemForm.getByLabel("Amount").fill("99999999999999");
  const loaded = page.waitForResponse((response) => response.url().endsWith("/overrides"));
  await itemForm.getByRole("button", { name: "Save and project" }).click();
  await loaded;
  await page.waitForTimeout(500);
  await expect(itemForm.getByRole("alert")).toHaveText(/^Amount:/);
  await page.keyboard.press("Escape");
  await expect(itemForm).toHaveCount(0);
  await expect(page.getByText(/^Amount:/)).toHaveCount(0);
  await page.getByRole("button", { name: /Add item/ }).click();
  await expect(itemForm.getByRole("heading", { name: "New item" })).toBeVisible();
  await expect(itemForm.getByRole("alert")).toHaveCount(0);
  await itemForm.getByLabel("Amount").fill("100");
  await itemForm.getByRole("button", { name: "Save and project" }).click();

  await expect(page.getByText("Card payment").first()).toBeVisible();
  const projectionPanel = page.locator("section.projection-panel").first();
  await expect(page.locator("section.projection-panel")).toHaveCount(1);
  await expect(projectionPanel.getByRole("heading", { name: "90-day projection" })).toBeVisible();
  await expect(projectionPanel.locator(".panel-heading p")).toHaveText(
    /\w{3} \d{1,2} — \w{3} \d{1,2}/,
  );
  await expect(
    projectionPanel.locator('svg[aria-label="Projected balance line chart"]'),
  ).toBeVisible();

  await page.getByRole("button", { name: /Add item/ }).click();
  const incomeForm = page.locator("form.item-form");
  await incomeForm.getByRole("button", { name: "Income", exact: true }).click();
  await incomeForm.getByLabel("Name").fill("Paycheck");
  await incomeForm.getByLabel("Amount").fill("900");
  await incomeForm.getByLabel("First date").fill("2026-08-25");
  await incomeForm.getByRole("button", { name: "Save and project" }).click();

  await expect(page.getByText("Paycheck")).toBeVisible();
  const panel = page.getByRole("complementary");
  await expect(panel).toContainText(/Move Card payment from Aug 24 to Aug \d\d/);
  const promised = await panel.locator("dd", { hasText: "With this change" }).allInnerTexts();
  await expect(page.getByRole("button", { name: "Apply recommendation" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Apply recommendation" }).first().click();
  await expect(
    page.getByText(/Applied as a hypothetical schedule change for Card payment/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo change" }).first()).toBeVisible();
  // The plan now has the numbers that were shown before.
  const lowest = page.locator(".metric-card", { hasText: "Lowest projected" });
  await expect(lowest).toContainText(promised[0].replace("With this change: ", ""));
  expect(promised[1]).toBe("With this change: 0");
  await expect(lowest).toContainText("No negative days");
  await page.getByRole("button", { name: "Undo change" }).first().click();
  await expect(
    page.getByText(/Applied as a hypothetical schedule change for Card payment/),
  ).toBeHidden();
  await expect(page.getByRole("button", { name: "Apply recommendation" }).first()).toBeVisible();

  // A new user on the same tab must not see the previous user's data, and can leave without saving any.
  // Leave an edited form and a slow export behind when signing out.
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await page.getByRole("button", { name: "Edit Card payment" }).click();
  await page
    .locator("form.item-form")
    .getByRole("button", { name: /Cancel|Close/ })
    .first()
    .click();
  let downloads = 0;
  page.on("download", () => (downloads += 1));
  await page.route("**/export", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue().catch(() => undefined);
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: /Export data/ }).click();
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(`second-${email}`);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Bills", exact: true })).toBeVisible();
  await expect(page.getByText("Card payment")).toHaveCount(0);
  await page.getByRole("button", { name: /Add item/ }).click();
  await expect(page.locator("form.item-form").getByLabel("Name")).toHaveValue("");
  await page
    .locator("form.item-form")
    .getByRole("button", { name: /Cancel|Close/ })
    .first()
    .click();
  await page.waitForTimeout(2000);
  expect(downloads).toBe(0);
  await page.unroute("**/export");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  // Signing back in must return the first user's saved plan.
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign in to cashflow/ }).click();
  await expect(page.getByRole("button", { name: "Apply recommendation" }).first()).toBeVisible();

  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Bills", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Card payment" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause Card payment" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete Card payment" })).toBeVisible();
  await page.getByRole("button", { name: "Pause Card payment" }).click();
  await expect(page.getByRole("button", { name: "Resume Card payment" })).toBeVisible();
  await page.getByRole("button", { name: "Resume Card payment" }).click();
  await expect(page.getByRole("button", { name: "Pause Card payment" })).toBeVisible();
  await page.getByRole("button", { name: "Edit Card payment" }).click();
  await expect(page.getByRole("heading", { name: "Edit item" })).toBeVisible();
  await page.locator("form.item-form").getByLabel("Amount").fill("110");
  await page.locator("form.item-form").getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved to your account").first()).toBeVisible();
  await page.getByRole("button", { name: "Delete Card payment" }).click();
  await expect(page.getByRole("dialog", { name: /Delete Card payment/ })).toContainText(
    "remove future occurrences from the projection",
  );
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Edit Card payment" })).toBeVisible();
  await page.getByRole("button", { name: "Delete Card payment" }).click();
  await page.getByRole("button", { name: "Delete item" }).click();
  await expect(page.getByRole("button", { name: "Edit Card payment" })).toBeHidden();

  await page.getByRole("button", { name: "Income", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Income", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Paycheck" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause Paycheck" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete Paycheck" })).toBeVisible();
  await page.getByRole("button", { name: "Edit Paycheck" }).click();
  await expect(page.getByRole("heading", { name: "Edit item" })).toBeVisible();
  await page.locator("form.item-form").getByLabel("Amount").fill("910");
  await page.locator("form.item-form").getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved to your account").first()).toBeVisible();
  await page.getByRole("button", { name: "Delete Paycheck" }).click();
  await expect(page.getByRole("dialog", { name: /Delete Paycheck/ })).toContainText(
    "remove future occurrences from the projection",
  );
  await page.getByRole("button", { name: "Delete item" }).click();
  await expect(page.getByRole("button", { name: "Edit Paycheck" })).toBeHidden();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Keep your account in your hands", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Export data/ })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export data/ }).click();
  await expect(downloadPromise).resolves.toBeTruthy();
  page.once("dialog", (dialog) => {
    expect(dialog.type()).toBe("confirm");
    void dialog.accept();
  });
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign in to cashflow/ }).click();
  await expect(page.getByText("Invalid email or password")).toBeVisible();
});
