import { expect, test, type Page } from "@playwright/test";
import type { Event } from "../../src/api";
import { mockPlan } from "./mockPlan";
import { plan, TODAY } from "./plans";

const event = (name: string, amount: number, date: string): Event => ({
  name,
  amount: String(amount),
  source_date: date,
  posted_date: date,
  kind: amount > 0 ? "income" : "bill",
});

/** Fine until the 20th, under the $100 cushion until rent, below zero until pay, then fine to March 15. */
const events: [string, string, number][] = [
  ["2026-12-18", "Phone", -60],
  ["2026-12-20", "Car repair", -150],
  ["2026-12-28", "Rent", -700],
  ["2027-01-04", "Pay", 900],
];
const days = plan(
  TODAY,
  300,
  events.map(([date, , amount]) => [date, amount]),
).map((day, index, all) => ({
  ...day,
  opening_balance: index ? all[index - 1].closing_balance : "300.00",
  events: events
    .filter(([date]) => date === day.date)
    .map(([date, name, amount]) => event(name, amount, date)),
}));

const panel = (page: Page) => page.locator("section.activity");
const view = (page: Page, name: "List" | "Calendar") =>
  panel(page).getByRole("group", { name: "Show days as" }).getByRole("button", { name });
const month = (page: Page) => panel(page).locator(".calendar-heading h3");

async function openCalendar(page: Page) {
  await mockPlan(page, days, { cushion: "100" });
  await view(page, "Calendar").click();
}

test("the list stays the first view, and the switch says which is shown", async ({ page }) => {
  await mockPlan(page, days, { cushion: "100" });
  await expect(view(page, "List")).toHaveAttribute("aria-pressed", "true");
  await expect(view(page, "Calendar")).toHaveAttribute("aria-pressed", "false");
  await expect(panel(page).locator(".day-list")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "View all days" })).toBeVisible();

  await view(page, "Calendar").click();
  await expect(view(page, "Calendar")).toHaveAttribute("aria-pressed", "true");
  await expect(view(page, "List")).toHaveAttribute("aria-pressed", "false");
  await expect(panel(page).locator(".day-list")).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "View all days" })).toHaveCount(0);

  await view(page, "List").click();
  await expect(panel(page).locator(".day-list .day-row")).toHaveCount(7);
});

test("the calendar opens on the plan's first month and stops at its last", async ({ page }) => {
  await openCalendar(page);
  const previous = panel(page).getByRole("button", { name: "Previous month" });
  const next = panel(page).getByRole("button", { name: "Next month" });
  await expect(month(page)).toHaveText("December 2026");
  await expect(previous).toBeDisabled();
  await expect(panel(page).locator(".calendar-summary")).toHaveText(
    "December: 4 days below zero, 8 under your cushion",
  );
  await expect(panel(page).locator("th")).toHaveText(["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]);

  // December 1 to 15 come before the plan: shown, but not buttons.
  const grid = panel(page).locator(".calendar-grid");
  await expect(grid.locator(".calendar-day.outside").first()).toHaveText(
    "1: not in this projection",
  );
  await expect(grid.locator("button.calendar-day")).toHaveCount(16);
  await expect(grid.locator(".calendar-day.outside")).toHaveCount(15);
  await expect(grid.locator(".calendar-day.short")).toHaveCount(4);
  await expect(grid.locator(".calendar-day.tight")).toHaveCount(8);

  for (const [name, summary] of [
    ["January 2027", "January: 3 days below zero"],
    ["February 2027", "February: no short days"],
    ["March 2027", "March: no short days"],
  ]) {
    await next.click();
    await expect(month(page)).toHaveText(name);
    await expect(panel(page).locator(".calendar-summary")).toHaveText(summary);
  }
  await expect(next).toBeDisabled();
  await expect(previous).toBeEnabled();
  // The plan's 90 days end on March 15.
  await expect(grid.locator("button.calendar-day")).toHaveCount(15);
  await expect(grid.locator(".calendar-day.outside")).toHaveCount(16);
  await previous.click();
  await expect(month(page)).toHaveText("February 2027");
});

test("each day says everything, not only its colour", async ({ page }) => {
  await openCalendar(page);
  const grid = panel(page).locator(".calendar-grid");
  await expect(grid.getByRole("button", { name: "Friday, December 18" })).toHaveAccessibleName(
    "Friday, December 18: $240, OK, 1 bill",
  );
  const tight = grid.getByRole("button", { name: "Sunday, December 20" });
  await expect(tight).toHaveAccessibleName("Sunday, December 20: $90, under your cushion, 1 bill");
  await expect(tight).toContainText("~");
  await expect(tight).toContainText("$90");
  const short = grid.getByRole("button", { name: "Tuesday, December 29" });
  await expect(short).toHaveAccessibleName(
    "Tuesday, December 29: -$610, below zero, no scheduled items",
  );
  await expect(short).toContainText("−");
  await expect(short).toContainText("−$610");
  // Days with bills or pay have a dot, the rest do not.
  await expect(grid.locator(".calendar-dot")).toHaveCount(3);
  await expect(panel(page).locator(".calendar-legend li")).toHaveText([
    "−Below zero",
    "~Under your cushion",
    "✓OK",
    "Has income or bills",
    "Not in this projection",
  ]);
});

test("any day in the plan opens its details, also from the keyboard", async ({ page }) => {
  await openCalendar(page);
  const dialog = page.getByRole("dialog");
  await panel(page).getByRole("button", { name: "Friday, December 18" }).click();
  await expect(dialog.locator(".eyebrow")).toHaveText("Projected day");
  await expect(dialog.getByRole("heading")).toHaveText("Friday, December 18");
  await expect(dialog).toContainText("Opening balance: $300");
  await expect(dialog).toContainText("Phone: -$60");
  await expect(dialog).toContainText("Closing balance: $240");
  await expect(dialog).toContainText("✓ OK");
  await expect(dialog.locator(".fine-print")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Tab reaches the switch, the month buttons and the days. Enter and Space open a day.
  await view(page, "Calendar").focus();
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("button", { name: "Next month" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("button", { name: /^Wednesday, December 16/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("No scheduled items.");
  await expect(dialog).toContainText("✓ OK");
  await page.keyboard.press("Escape");

  await panel(page).getByRole("button", { name: "Sunday, December 20" }).focus();
  await page.keyboard.press("Space");
  await expect(dialog).toContainText("Car repair: -$150");
  await expect(dialog).toContainText("~ Under your cushion");
  await page.keyboard.press("Escape");

  await panel(page).getByRole("button", { name: "Monday, December 28" }).click();
  await expect(dialog.locator(".eyebrow")).toHaveText("Negative day");
  await expect(dialog).toContainText("− Below zero");
  await expect(dialog.locator(".negative")).toHaveText("-$610");
});

test("the list still opens only days below zero", async ({ page }) => {
  await mockPlan(page, days, { cushion: "100" });
  await panel(page)
    .getByRole("button", { name: /View all days/ })
    .click();
  await panel(page).locator(".day-row").first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await panel(page)
    .getByRole("button", { name: /Below zero/ })
    .first()
    .click();
  await expect(page.getByRole("dialog").locator(".eyebrow")).toHaveText("Negative day");
});

test("the calendar cells grow with the text size", async ({ page }) => {
  await openCalendar(page);
  const day = panel(page).getByRole("button", { name: "Sunday, December 20" });
  const before = (await day.boundingBox())!.height;
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  await expect.poll(async () => (await day.boundingBox())!.height).toBeGreaterThan(before * 1.5);
  // Nothing inside is cut off.
  const clipped = await day.evaluate((button) =>
    [...button.querySelectorAll("span")].some((part) => {
      const inner = part.getBoundingClientRect();
      const outer = button.getBoundingClientRect();
      return inner.right > outer.right + 1 || inner.bottom > outer.bottom + 1;
    }),
  );
  expect(clipped).toBe(false);
});

test("small screens leave out the amounts but keep them in each day's label", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await openCalendar(page);
  const day = panel(page).getByRole("button", { name: /^Sunday, December 20/ });
  await expect(day.locator(".calendar-amount")).toBeHidden();
  await expect(day.locator(".calendar-mark")).toBeVisible();
  await expect(day).toHaveAccessibleName("Sunday, December 20: $90, under your cushion, 1 bill");
  await page.setViewportSize({ width: 421, height: 800 });
  await expect(day.locator(".calendar-amount")).toBeVisible();
});

// The plan's dates are calendar days, so the time zone must never move them.
for (const timezoneId of ["Pacific/Kiritimati", "Pacific/Honolulu"])
  test.describe(`in a browser in ${timezoneId}`, () => {
    test.use({ timezoneId });

    test("every day stays on its own date and weekday", async ({ page }) => {
      await openCalendar(page);
      await expect(month(page)).toHaveText("December 2026");
      const grid = panel(page).locator(".calendar-grid");
      // December 16, 2026 is a Wednesday: the fourth square of the third row.
      const first = grid.locator("tbody tr").nth(2).locator("td").nth(3);
      await expect(first.getByRole("button")).toHaveAccessibleName(
        "Wednesday, December 16: $300, OK, no scheduled items",
      );
      await expect(grid.locator("button.calendar-day")).toHaveCount(16);
      await grid.getByRole("button", { name: /^Friday, December 18/ }).click();
      await expect(page.getByRole("dialog").getByRole("heading")).toHaveText("Friday, December 18");
      await expect(page.getByRole("dialog")).toContainText("Phone: -$60");
    });
  });
