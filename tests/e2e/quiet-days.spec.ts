import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mockPlan } from "./mockPlan";
import { addDays, plan, TODAY } from "./plans";
import { openUiPlan } from "./uiPlan";

/*
 * Days with no money in or out are grouped in the list of days, so the days that matter stand out.
 * The made-up plan: Phone on Dec 18, Rent moved from Dec 26 to Dec 28, below zero from Dec 30 to Jan 3,
 * and pay on Jan 4 and Jan 18. The rules themselves are in quiet-days-table.spec.ts.
 */
test.use({ timezoneId: "UTC", locale: "en-US" });

const panel = (page: Page) => page.locator("section.activity");
const list = (page: Page) => panel(page).locator(".day-list");
const groups = (page: Page) => list(page).locator(".quiet-group");
const lateDecember = (page: Page) =>
  list(page).getByRole("button", {
    name: "Dec 19 to Dec 27: No payments for 9 days. $940",
    exact: true,
  });

test("the first days group the quiet ones, and every day can still be reached", async ({
  page,
}) => {
  await openUiPlan(page);
  // Today, Dec 17 on its own, Phone, then Dec 19 to 22 in one row.
  await expect(list(page).locator(".day-row")).toHaveCount(3);
  await expect(groups(page)).toHaveCount(1);
  await expect(groups(page)).toContainText("Dec 19 to Dec 22");
  await expect(groups(page)).toContainText("No payments for 4 days");
  await expect(groups(page)).toContainText("$940");

  await panel(page)
    .getByRole("button", { name: /View all days/ })
    .click();
  await expect(groups(page)).toHaveCount(3);
  await expect(groups(page).nth(0)).toContainText("Dec 19 to Dec 27");
  await expect(groups(page).nth(1)).toContainText("Jan 5 to Jan 17");
  await expect(groups(page).nth(2)).toContainText("Jan 19 to Mar 15");
  await expect(groups(page).nth(2)).toContainText("No payments for 56 days");
});

test("days that matter are never inside a group", async ({ page }) => {
  await openUiPlan(page);
  await panel(page)
    .getByRole("button", { name: /View all days/ })
    .click();
  // Every day below zero has its own row, with or without a payment, the lowest day among them.
  await expect(list(page).locator(".day-row.danger")).toHaveCount(5);
  for (const day of ["Wednesday, Dec 30", "Thursday, Dec 31", "Sunday, Jan 3"])
    await expect(
      list(page).getByRole("button", { name: new RegExp(`^${day}: .*, below zero$`) }),
    ).toBeVisible();
  // Today, the moved Rent and each payday too.
  await expect(list(page).getByRole("button", { name: /^Wednesday, Dec 16: / })).toBeVisible();
  await expect(list(page).locator(".day-row", { hasText: "Moved from Dec 26" })).toBeVisible();
  await expect(list(page).locator(".day-row", { hasText: "Paycheck" })).toHaveCount(2);
  // Nothing is hidden while the groups are closed, and 90 days take 15 rows.
  await expect(list(page).locator(".quiet-days")).toHaveCount(0);
  await expect(list(page).locator(".day-row, .quiet-group")).toHaveCount(15);
});

test("a group opens and closes by keyboard, and says so to a screen reader", async ({ page }) => {
  await openUiPlan(page);
  await panel(page)
    .getByRole("button", { name: /View all days/ })
    .click();
  const group = lateDecember(page);
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await expect(group).not.toHaveAttribute("aria-controls");

  await group.focus();
  await page.keyboard.press("Enter");
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(group).toBeFocused();
  const opened = page.locator(`#${await group.getAttribute("aria-controls")}`);
  await expect(opened.locator(".day-row")).toHaveCount(9);
  // Each day shows the group's balance, so the balance on the group is true.
  for (const balance of await opened.locator(".day-balance").allInnerTexts())
    expect(balance).toBe("$940");
  await expect(opened.locator(".day-row").first()).toContainText("No payments");

  // A day inside opens its details, and the keyboard goes back to it.
  const day = opened.getByRole("button", {
    name: "Wednesday, Dec 23: No payments. $940",
    exact: true,
  });
  await day.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("No payments.");
  await page.keyboard.press("Escape");
  await expect(day).toBeFocused();

  await group.press("Space");
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await expect(list(page).locator(".quiet-days")).toHaveCount(0);
  // It is at least as tall as a day row, easy to press.
  expect(Math.round((await group.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
});

test("the list and its groups come back after the week view", async ({ page }) => {
  await openUiPlan(page);
  const show = panel(page).getByRole("group", { name: "Show days as" });
  await show.getByRole("button", { name: "Week" }).click();
  await expect(list(page)).toHaveCount(0);
  await expect(panel(page).locator(".week-row").first()).toBeVisible();
  await show.getByRole("button", { name: "List" }).click();
  await expect(groups(page)).toHaveCount(1);
  await panel(page)
    .getByRole("button", { name: /View all days/ })
    .click();
  await expect(groups(page)).toHaveCount(3);
  await panel(page)
    .getByRole("button", { name: /Show less/ })
    .click();
  await expect(groups(page)).toHaveCount(1);
});

test("today and the lowest day stay on their own when the balance is older", async ({ page }) => {
  // The balance is from six days ago and nothing is due: every day is the same.
  await mockPlan(page, plan(addDays(TODAY, -6), 500, []));
  await panel(page)
    .getByRole("button", { name: /View all days/ })
    .click();
  // Dec 10 is the plan's lowest day, the first at $500, and Dec 16 is today and the lowest from today on.
  await expect(list(page).locator(".day-row")).toHaveCount(2);
  await expect(list(page).getByRole("button", { name: /^Thursday, Dec 10: / })).toBeVisible();
  await expect(list(page).getByRole("button", { name: /^Wednesday, Dec 16: / })).toBeVisible();
  await expect(groups(page)).toHaveText([/^Dec\s11 to Dec\s15/, /^Dec\s17 to Mar\s9/]);
});

test("at a 32px text size and 320px wide, an open group does not scroll sideways", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openUiPlan(page);
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  await panel(page)
    .getByRole("button", { name: /View all days/ })
    .click();
  await lateDecember(page).click();
  await expect(lateDecember(page)).toHaveAttribute("aria-expanded", "true");
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sideways).toBe(0);
  // Each date stays in one piece when the row wraps.
  expect(await lateDecember(page).locator(".quiet-dates strong").textContent()).toBe(
    "Dec\u00a019 to Dec\u00a027",
  );
});

for (const theme of ["light", "dark"])
  test(`all days with a group open have no WCAG 2.2 AA issues in the ${theme} theme`, async ({
    page,
  }) => {
    await openUiPlan(page, theme);
    await panel(page)
      .getByRole("button", { name: /View all days/ })
      .click();
    await lateDecember(page).click();
    await expect(lateDecember(page)).toHaveAttribute("aria-expanded", "true");
    const results = await new AxeBuilder({ page })
      .include("section.activity")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    // Label in Name is checked here too: each row's name holds the words it shows.
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
