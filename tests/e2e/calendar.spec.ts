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
const view = (page: Page, name: "List" | "Week" | "Month") =>
  panel(page).getByRole("group", { name: "Show days as" }).getByRole("button", { name });
const month = (page: Page) => panel(page).locator(".calendar-heading h3");

async function openCalendar(page: Page) {
  await mockPlan(page, days, { cushion: "100" });
  await view(page, "Month").click();
}

test("the list stays the first view, and the switch says which is shown", async ({ page }) => {
  await mockPlan(page, days, { cushion: "100" });
  await expect(view(page, "List")).toHaveAttribute("aria-pressed", "true");
  await expect(view(page, "Week")).toHaveAttribute("aria-pressed", "false");
  await expect(view(page, "Month")).toHaveAttribute("aria-pressed", "false");
  await expect(panel(page).locator(".day-list")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "View all days" })).toBeVisible();

  await view(page, "Month").click();
  await expect(view(page, "Month")).toHaveAttribute("aria-pressed", "true");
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
    "In the month shown: below zero Dec 28–31 · lowest −$610 on Dec 28 · 8 under your cushion",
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
    ["January 2027", "In the month shown: below zero Jan 1–3 · lowest −$610 on Jan 1"],
    ["February 2027", "In the month shown: no days below zero · lowest $290 on Feb 1"],
    ["March 2027", "In the month shown: no days below zero · lowest $290 on Mar 1"],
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
  ]);
  // Bills and pay only add the dot: a day keeps the fill of its status.
  const fill = (date: string) =>
    grid
      .getByRole("button", { name: date })
      .evaluate((button) => getComputedStyle(button).backgroundColor);
  expect(await fill("Monday, December 28")).toBe(await fill("Tuesday, December 29"));
  expect(await fill("Friday, December 18")).toBe(await fill("Saturday, December 19"));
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

  // Tab reaches the switch, Today, the month buttons and the days. Enter and Space open a day.
  await view(page, "Month").focus();
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("button", { name: "Today", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("button", { name: "Next month" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    panel(page).getByRole("button", { name: /^Today, Wednesday, December 16/ }),
  ).toBeFocused();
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

test("the list opens any day too, each row named for a screen reader", async ({ page }) => {
  await mockPlan(page, days, { cushion: "100" });
  await panel(page)
    .getByRole("button", { name: /View all days/ })
    .click();
  const dialog = page.getByRole("dialog");
  const fine = panel(page).getByRole("button", {
    name: "Friday, December 18: Phone -$60. Balance $240",
    exact: true,
  });
  expect(Math.round((await fine.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  await fine.click();
  await expect(dialog.locator(".eyebrow")).toHaveText("Projected day");
  await expect(dialog).toContainText("Phone: -$60");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(fine).toBeFocused(); // The keyboard goes back to the row.

  await panel(page)
    .getByRole("button", { name: "Wednesday, December 16: no scheduled events. Balance $300" })
    .press("Enter");
  await expect(dialog).toContainText("No scheduled items.");
  await page.keyboard.press("Escape");
  await panel(page)
    .getByRole("button", { name: "Monday, December 28: Rent -$700. Balance -$610, below zero" })
    .click();
  await expect(dialog.locator(".eyebrow")).toHaveText("Negative day");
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
        /^(Today, )?Wednesday, December 16: \$300, OK, no scheduled items$/,
      );
      // Today is the device's own date there, which can be a day after the plan's first day.
      const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
      await expect(grid.locator(".calendar-day.today")).toHaveCount(1);
      await expect(grid.locator(".calendar-day.today")).toHaveAccessibleName(
        new RegExp(`^Today, \\w+, December ${Number(today.slice(8))}:`),
      );
      await expect(grid.locator("button.calendar-day")).toHaveCount(16);
      await grid.getByRole("button", { name: /^Friday, December 18/ }).click();
      await expect(page.getByRole("dialog").getByRole("heading")).toHaveText("Friday, December 18");
      await expect(page.getByRole("dialog")).toContainText("Phone: -$60");
    });
  });

test("today is marked when the plan covers it, also when the plan starts earlier", async ({
  page,
}) => {
  // The balance date is December 10, and the device's date is December 16.
  await mockPlan(page, plan("2026-12-10", 300, []), { cushion: "100" });
  await view(page, "Month").click();
  const grid = panel(page).locator(".calendar-grid");
  const today = grid.locator(".calendar-day.today");
  await expect(today).toHaveCount(1);
  await expect(today).toHaveAccessibleName(
    "Today, Wednesday, December 16: $300, OK, no scheduled items",
  );
  await expect(grid.getByRole("button", { name: /^Thursday, December 10/ })).not.toHaveClass(
    /today/,
  );
  // A filled circle in the accent color, with its text color on top.
  const number = today.locator(".calendar-number");
  const [fill, text, accent, onAccent] = await number.evaluate((part) => {
    const style = getComputedStyle(document.documentElement);
    const probe = (name: string) => {
      const span = document.body.appendChild(document.createElement("span"));
      span.style.color = style.getPropertyValue(name);
      const color = getComputedStyle(span).color;
      span.remove();
      return color;
    };
    return [
      getComputedStyle(part).backgroundColor,
      getComputedStyle(part).color,
      probe("--accent"),
      probe("--on-accent"),
    ];
  });
  expect([fill, text]).toEqual([accent, onAccent]);
  await expect(grid.getByRole("button", { name: /^Today, / })).toHaveCount(1);
});

test("no day is marked as today when the plan does not cover today", async ({ page }) => {
  // Ninety days from September 1 end on November 29, before December 16.
  await mockPlan(page, plan("2026-09-01", 300, []));
  await view(page, "Month").click();
  const next = panel(page).getByRole("button", { name: "Next month" });
  for (const name of ["September 2026", "October 2026", "November 2026"]) {
    await expect(month(page)).toHaveText(name);
    await expect(panel(page).locator(".calendar-day.today")).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: /^Today, / })).toHaveCount(0);
    if (name !== "November 2026") await next.click();
  }
});

/** December 31, 2026 is a Thursday. Fine to January 3, then below zero from Monday, January 4. */
async function openLateStart(page: Page) {
  await mockPlan(page, plan("2026-12-31", 1015, [["2027-01-04", -1350]]));
  await page.clock.setFixedTime(new Date(2026, 11, 31, 12));
  await page.reload();
  await expect(panel(page).locator(".panel-heading p")).toContainText("First shortfall: Jan 4");
}

test("a plan that starts near a month's end opens on the next month", async ({ page }) => {
  await openLateStart(page);
  await view(page, "Month").click();
  const summary = panel(page).locator(".calendar-summary");
  await expect(month(page)).toHaveText("January 2027");
  await expect(summary).toHaveText(
    "In the month shown: below zero Jan 4–31 · lowest −$335 on Jan 4",
  );
  // December, with only today in the plan, is one step back, and Today goes there too.
  await panel(page).getByRole("button", { name: "Previous month" }).click();
  await expect(month(page)).toHaveText("December 2026");
  // Says it is only about December, so it never seems to argue with the first shortfall above.
  await expect(summary).toHaveText(
    "In the month shown: no days below zero · lowest $1,015 on Dec 31",
  );
  await panel(page).getByRole("button", { name: "Next month" }).click();
  await panel(page).getByRole("button", { name: "Today", exact: true }).click();
  await expect(month(page)).toHaveText("December 2026");
  await expect(panel(page).locator(".calendar-day.today")).toHaveCount(1);
});

test("every date outside the plan has the same muted color", async ({ page }) => {
  // A review screenshot showed some of these numbers blue or orange. That was the screen's text smoothing.
  await openLateStart(page);
  await view(page, "Month").click();
  await panel(page).getByRole("button", { name: "Previous month" }).click();
  const numbers = panel(page).locator(".calendar-day.outside .calendar-number");
  await expect(numbers).toHaveCount(30);
  const [colors, muted] = await numbers.first().evaluate(() => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue("--muted");
    const color = getComputedStyle(probe).color;
    probe.remove();
    const all = [...document.querySelectorAll(".calendar-day.outside .calendar-number")];
    return [[...new Set(all.map((number) => getComputedStyle(number).color))], color];
  });
  expect(colors).toEqual([muted]);
});

test("a month with a shortfall is never skipped, however few of its days are in the plan", async ({
  page,
}) => {
  // December 26 is a Saturday. Rent on the 28th leaves the plan below zero until pay on January 4.
  await mockPlan(
    page,
    plan("2026-12-26", 1000, [
      ["2026-12-28", -1200],
      ["2027-01-04", 1500],
    ]),
  );
  await view(page, "Month").click();
  await expect(month(page)).toHaveText("December 2026");
  await expect(panel(page).locator(".calendar-summary")).toHaveText(
    "In the month shown: below zero Dec 28–31 · lowest −$200 on Dec 28",
  );
  await expect(panel(page).locator(".calendar-day.short")).toHaveCount(4);
});

test("a month with days under the cushion is never skipped either", async ({ page }) => {
  await mockPlan(page, plan("2026-12-31", 1015, []), { cushion: "1100" });
  await page.clock.setFixedTime(new Date(2026, 11, 31, 12));
  await page.reload();
  await view(page, "Month").click();
  await expect(month(page)).toHaveText("December 2026");
  await expect(panel(page).locator(".calendar-day.tight")).toHaveCount(1);
});
