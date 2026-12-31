import { expect, test, type Page } from "@playwright/test";
import type { Event } from "../../src/api";
import { mockPlan } from "./mockPlan";
import { plan, TODAY } from "./plans";

// The Week view, the Today button, and the view this browser remembers. Made-up days and amounts only.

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
const view = (page: Page, name: "List" | "Week" | "Month") =>
  panel(page).getByRole("group", { name: "Show days as" }).getByRole("button", { name });
const heading = (page: Page) => panel(page).locator(".calendar-heading h3");
const summary = (page: Page) => panel(page).locator(".calendar-summary");
const rows = (page: Page) => panel(page).locator(".week-rows > li");
const button = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });

async function openWeek(page: Page) {
  await mockPlan(page, days, { cushion: "100" });
  await view(page, "Week").click();
}

test("the switch offers List, Week and Month, with List first on a new device", async ({
  page,
}) => {
  await mockPlan(page, days, { cushion: "100" });
  const group = panel(page).getByRole("group", { name: "Show days as" });
  await expect(group.getByRole("button")).toHaveText(["List", "Week", "Month"]);
  await expect(view(page, "List")).toHaveAttribute("aria-pressed", "true");
  await view(page, "Week").click();
  await expect(view(page, "Week")).toHaveAttribute("aria-pressed", "true");
  await expect(view(page, "List")).toHaveAttribute("aria-pressed", "false");
  await expect(view(page, "Month")).toHaveAttribute("aria-pressed", "false");
  await expect(panel(page).locator(".day-list")).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "View all days" })).toHaveCount(0);
  // Every control is at least 44 pixels tall.
  for (const control of [
    view(page, "List"),
    view(page, "Week"),
    view(page, "Month"),
    button(page, "Today"),
    button(page, "Previous week"),
    button(page, "Next week"),
    rows(page).nth(3).getByRole("button"),
  ])
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("a week is seven rows from Sunday, with balances and every bill and pay by name", async ({
  page,
}) => {
  await openWeek(page);
  await expect(heading(page)).toHaveText("Week of Dec 13");
  await expect(heading(page)).toHaveAttribute("aria-live", "polite");
  await expect(summary(page)).toHaveText(
    "In the week shown: no days below zero · lowest $240 on Dec 18 · 1 bill",
  );
  await expect(rows(page)).toHaveCount(7);
  await expect(rows(page).locator(".week-date")).toHaveText([
    "Sun, Dec 13",
    "Mon, Dec 14",
    "Tue, Dec 15",
    "✓Wed, Dec 16Today",
    "✓Thu, Dec 17",
    "✓Fri, Dec 18",
    "✓Sat, Dec 19",
  ]);
  // The plan starts on December 16. The days before it say so, with no balance and no button.
  for (const [index, date] of ["Sun, Dec 13", "Mon, Dec 14", "Tue, Dec 15"].entries()) {
    await expect(rows(page).nth(index)).toHaveText(`${date}Not in this projection`);
    await expect(rows(page).nth(index).getByRole("button")).toHaveCount(0);
  }
  await expect(panel(page).locator("button.week-row")).toHaveCount(4);

  const friday = button(page, "Friday, December 18: $240, OK, 1 bill. Phone −$60");
  await expect(friday).toHaveClass(/\bok\b/);
  await expect(friday.locator(".week-balance")).toHaveText("$240");
  await expect(friday.locator(".calendar-mark")).toHaveText("✓");
  await expect(friday.locator(".week-item")).toHaveText(["Phone −$60"]);
  await expect(panel(page).locator(".calendar-legend li")).toHaveText([
    "−Below zero",
    "~Under your cushion",
    "✓OK",
  ]);

  await button(page, "Next week").click();
  await expect(heading(page)).toHaveText("Week of Dec 20");
  await expect(summary(page)).toHaveText(
    "In the week shown: no days below zero · lowest $90 on Dec 20 · 7 under your cushion · 1 bill",
  );
  const sunday = button(
    page,
    "Sunday, December 20: $90, under your cushion, 1 bill. Car repair −$150",
  );
  await expect(sunday).toHaveClass(/\btight\b/);
  await expect(sunday.locator(".week-balance")).toHaveText("$90");
  await expect(sunday.locator(".calendar-mark")).toHaveText("~");
});

test("days below zero say so in words and marks, not only in red", async ({ page }) => {
  await openWeek(page);
  await button(page, "Next week").click();
  await button(page, "Next week").click();
  // One run below zero that goes into January.
  await expect(heading(page)).toHaveText("Week of Dec 27");
  await expect(summary(page)).toHaveText(
    "In the week shown: below zero Dec 28–Jan 2 · lowest −$610 on Dec 28 · 1 under your cushion · 1 bill",
  );
  const rent = button(page, "Monday, December 28: -$610, below zero, 1 bill. Rent −$700");
  await expect(rent).toHaveClass(/\bshort\b/);
  await expect(rent.locator(".week-balance")).toHaveText("−$610");
  await expect(rent.locator(".calendar-mark")).toHaveText("−");
  await expect(rent.locator(".week-item")).toHaveText("Rent −$700");
  await expect(
    button(page, "Tuesday, December 29: -$610, below zero, no scheduled items"),
  ).toContainText("−$610");
  await expect(panel(page).locator(".week-row.short")).toHaveCount(6);

  await rent.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".eyebrow")).toHaveText("Negative day");
  await expect(dialog.getByRole("heading")).toHaveText("Monday, December 28");
  await expect(dialog).toContainText("Rent: -$700");
  await expect(dialog).toContainText("− Below zero");
  await page.keyboard.press("Escape");

  await button(page, "Next week").click();
  await expect(summary(page)).toHaveText(
    "In the week shown: below zero Jan 3 · lowest −$610 on Jan 3 · 1 income",
  );
  await expect(button(page, "Monday, January 4: $290, OK, 1 income. Pay $900")).toBeVisible();
});

test("the arrows stop at the projection's first and last week", async ({ page }) => {
  await openWeek(page);
  const previous = button(page, "Previous week");
  const next = button(page, "Next week");
  await expect(previous).toBeDisabled();
  // From the week of December 13 to the week of March 14, when the 90 days end on March 15.
  for (let week = 0; week < 13; week++) await next.click();
  await expect(heading(page)).toHaveText("Week of Mar 14");
  await expect(next).toBeDisabled();
  await expect(previous).toBeEnabled();
  await expect(panel(page).locator("button.week-row")).toHaveCount(2);
  await expect(panel(page).locator(".week-row.outside")).toHaveCount(5);
  await expect(rows(page).last()).toHaveText("Sat, Mar 20Not in this projection");
  await previous.click();
  await expect(heading(page)).toHaveText("Week of Mar 7");
});

test("Today goes back to the week or month with today, and marks it", async ({ page }) => {
  await openWeek(page);
  const next = button(page, "Next week");
  for (let week = 0; week < 5; week++) await next.click();
  await expect(heading(page)).toHaveText("Week of Jan 17");
  await expect(panel(page).locator(".week-today")).toHaveCount(0);
  await button(page, "Today").click();
  await expect(heading(page)).toHaveText("Week of Dec 13");
  const today = panel(page).locator(".week-row.today");
  await expect(today).toHaveCount(1);
  await expect(today).toHaveAccessibleName(
    "Today, Wednesday, December 16: $300, OK, no scheduled items",
  );
  await expect(today.locator(".week-today")).toHaveText("Today");

  await view(page, "Month").click();
  await button(page, "Next month").click();
  await button(page, "Next month").click();
  await expect(heading(page)).toHaveText("February 2027");
  await button(page, "Today").click();
  await expect(heading(page)).toHaveText("December 2026");
  await expect(panel(page).locator(".calendar-day.today")).toHaveCount(1);
});

test("Today is turned off when the projection does not cover today", async ({ page }) => {
  // Ninety days from September 1 end on November 29, before December 16.
  await mockPlan(page, plan("2026-09-01", 300, []));
  await view(page, "Week").click();
  await expect(heading(page)).toHaveText("Week of Aug 30");
  await expect(button(page, "Today")).toBeDisabled();
  await expect(panel(page).locator(".week-row.today")).toHaveCount(0);
  await view(page, "Month").click();
  await expect(button(page, "Today")).toBeDisabled();
});

test("the week works from the keyboard", async ({ page }) => {
  await openWeek(page);
  // Tab reaches the switch, Today, the arrows and the days. Enter and Space open a day.
  await view(page, "Week").focus();
  await page.keyboard.press("Tab");
  await expect(view(page, "Month")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "Today")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "Next week")).toBeFocused(); // Previous week is turned off.
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Week of Dec 20");
  // Focus stays on Next week, so the next Tab reaches the week's first day.
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("button", { name: /^Sunday, December 20/ })).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".eyebrow")).toHaveText("Projected day");
  await expect(dialog).toContainText("Car repair: -$150");
  await expect(dialog).toContainText("~ Under your cushion");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await panel(page)
    .getByRole("button", { name: /^Monday, December 21/ })
    .focus();
  await page.keyboard.press("Space");
  await expect(dialog).toContainText("No scheduled items.");
});

test("rows grow with the text size, and nothing in them is cut off", async ({ page }) => {
  await openWeek(page);
  const row = button(page, "Friday, December 18: $240, OK, 1 bill. Phone −$60");
  const before = (await row.boundingBox())!.height;
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  await expect.poll(async () => (await row.boundingBox())!.height).toBeGreaterThan(before * 1.5);
  const clipped = await row.evaluate((element) =>
    [...element.querySelectorAll("span")].some((part) => {
      const inner = part.getBoundingClientRect();
      const outer = element.getBoundingClientRect();
      return inner.right > outer.right + 1 || inner.bottom > outer.bottom + 1;
    }),
  );
  expect(clipped).toBe(false);
});

test("the chosen view is remembered after a reload", async ({ page }) => {
  await openWeek(page);
  await expect(heading(page)).toHaveText("Week of Dec 13");
  expect(await page.evaluate(() => localStorage.getItem("cashflow-days-view"))).toBe("week");
  await page.reload();
  await expect(view(page, "Week")).toHaveAttribute("aria-pressed", "true");
  await expect(heading(page)).toHaveText("Week of Dec 13");

  await view(page, "Month").click();
  await page.reload();
  await expect(view(page, "Month")).toHaveAttribute("aria-pressed", "true");
  await expect(heading(page)).toHaveText("December 2026");

  await view(page, "List").click();
  await page.reload();
  await expect(view(page, "List")).toHaveAttribute("aria-pressed", "true");
  await expect(panel(page).locator(".day-list")).toBeVisible();
});

for (const stored of ["calendar", "day", ""])
  test(`an unknown saved view ("${stored}") opens the list`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("cashflow-days-view", value), stored);
    await mockPlan(page, days, { cushion: "100" });
    await expect(view(page, "List")).toHaveAttribute("aria-pressed", "true");
    await expect(panel(page).locator(".day-list")).toBeVisible();
  });

test("a plan that starts late in a week opens on the next week, and Today goes back", async ({
  page,
}) => {
  // December 31, 2026 is a Thursday. Fine to January 3, then below zero from Monday, January 4.
  await mockPlan(page, plan("2026-12-31", 1015, [["2027-01-04", -1350]]));
  await page.clock.setFixedTime(new Date(2026, 11, 31, 12));
  await page.reload();
  await expect(panel(page).locator(".panel-heading p")).toContainText("First shortfall: Jan 4");
  await view(page, "Week").click();
  await expect(heading(page)).toHaveText("Week of Jan 3");
  await expect(summary(page)).toHaveText(
    "In the week shown: below zero Jan 4–9 · lowest −$335 on Jan 4 · no scheduled items",
  );
  await expect(panel(page).locator(".week-row.outside")).toHaveCount(0);

  await button(page, "Today").click();
  await expect(heading(page)).toHaveText("Week of Dec 27");
  // Only about this week, so it never seems to argue with the first shortfall above.
  await expect(summary(page)).toHaveText(
    "In the week shown: no days below zero · lowest $1,015 on Dec 31 · no scheduled items",
  );
  await expect(panel(page).locator(".week-row.today")).toHaveCount(1);
  await expect(panel(page).locator(".week-row.outside")).toHaveCount(4);
  await expect(button(page, "Previous week")).toBeDisabled();
});

test("a week with a shortfall is never skipped", async ({ page }) => {
  // December 31, 2026 is a Thursday. Below zero from Friday, January 1, in the same week.
  await mockPlan(page, plan("2026-12-31", 1015, [["2027-01-01", -1350]]));
  await view(page, "Week").click();
  await expect(heading(page)).toHaveText("Week of Dec 27");
  await expect(summary(page)).toHaveText(
    "In the week shown: below zero Jan 1–2 · lowest −$335 on Jan 1 · no scheduled items",
  );
});

test("a week with days under the cushion is never skipped", async ({ page }) => {
  // Fine, but under a $1,100 cushion from the first day, Thursday, December 31.
  await mockPlan(page, plan("2026-12-31", 1015, []), { cushion: "1100" });
  await view(page, "Week").click();
  await expect(heading(page)).toHaveText("Week of Dec 27");
  await expect(panel(page).locator(".week-row.tight")).toHaveCount(3);
});
