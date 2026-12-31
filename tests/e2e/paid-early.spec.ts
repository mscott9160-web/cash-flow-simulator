import { expect, test, type Page } from "@playwright/test";
import { item, mockPlan } from "./mockPlan";
import { plan, TODAY } from "./plans";
import { signUp, startPlan } from "./start";

/** A date in the browser's own time zone, the way the app writes it, and how the page shows it. */
async function day(page: Page, daysFromToday: number) {
  return page.evaluate((days) => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + days);
    return {
      value: date.toLocaleDateString("en-CA"),
      shown: date.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    };
  }, daysFromToday);
}

test("a bill can be marked paid early from its day, and the mark undone", async ({ page }) => {
  await signUp(page, `paid-early-${crypto.randomUUID()}@example.com`);
  const due = await day(page, 10);
  // More than the balance, so its day is below zero and opens from the list.
  await startPlan(page, "100", undefined, { name: "Phone", amount: "500", date: due.value });
  const today = await day(page, 0);
  const paidOn = await day(page, 2);
  const list = page.locator(".day-list");
  await page.getByRole("button", { name: /View all days/ }).click();
  const phoneRows = list.locator(".day-row").filter({ hasText: "Phone" });
  await expect(phoneRows).toHaveCount(1);
  const dueRow = await phoneRows.locator(".date-block").innerText();

  await list.locator(".day-row.danger").first().click();
  const details = page.getByRole("dialog");
  await expect(details).toContainText("Phone: -$500");
  const mark = details.getByRole("button", { name: "I paid this early: Phone" });
  await mark.click();
  const form = details.getByRole("form", { name: "When did you pay Phone?" });
  const date = form.getByLabel("Date paid");
  await expect(date).toBeFocused();
  await expect(date).toHaveValue(today.value);
  await expect(form).toContainText(`Due ${due.shown}. You can pick up to 31 days early.`);
  await expect(date).toHaveAttribute("max", due.value);

  // The server's reasons are shown in the form.
  await date.fill((await day(page, 10 - 32)).value);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("alert")).toHaveText("You can mark a payment up to 31 days early.");
  await expect(date).toHaveAttribute("aria-invalid", "true");
  await date.fill((await day(page, 11)).value);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("alert")).toHaveText("Pick a date on or before the due date.");

  // Cancel gives the keyboard back to the button, and Escape closes only the form.
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  await expect(mark).toBeFocused();
  await mark.click();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(details).toBeVisible();
  await expect(mark).toBeFocused();

  // The form stays locked until its own save has finished.
  let release = () => {};
  await page.route("**/paid-early", async (route) => {
    await new Promise<void>((done) => (release = done));
    await route.continue();
  });
  await mark.click();
  await date.fill(paidOn.value);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("button", { name: "Saving…" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(form).toBeVisible();
  await expect(details.getByRole("button", { name: "Close" })).toBeDisabled();
  release();

  const notice = details.getByRole("status").filter({ hasText: "marked paid" });
  await expect(notice).toHaveText(`Phone, due ${due.shown}, marked paid on ${paidOn.shown}.`);
  await expect(notice).toBeFocused();
  await expect(form).toHaveCount(0);
  await expect(details).toContainText("No scheduled items."); // It is no longer on its due day.
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();

  // It is on the day it was paid, tagged, and only there.
  await expect(phoneRows).toHaveCount(1);
  await expect(phoneRows).toContainText(`Paid early (due ${due.shown})`);
  expect(await phoneRows.locator(".date-block").innerText()).not.toBe(dueRow);
  const marks = page.getByRole("region", { name: "Paid early" });
  await expect(marks).toContainText(`Phone: Paid early, was due ${due.shown}`);
  // A marked payment says so in its day, instead of offering the button again.
  await phoneRows.click();
  await expect(details).toContainText(`Phone: -$500Paid early (due ${due.shown})`);
  await expect(details.getByRole("button", { name: /I paid this early/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Undo puts it back on its due day.
  await marks.getByRole("button", { name: `Undo Phone, Paid early, was due ${due.shown}` }).click();
  await expect(marks).toHaveCount(0);
  await expect(phoneRows).toHaveCount(1);
  await expect(phoneRows).not.toContainText("Paid early");
  expect(await phoneRows.locator(".date-block").innerText()).toBe(dueRow);
  // A suggestion's Undo is for moves only.
  await expect(page.getByRole("button", { name: /Undo change/ })).toHaveCount(0);
});

test("income has no button, and a bill paid on its due date says Paid", async ({ page }) => {
  const rent = item("bill", 1, "Rent");
  const pay = item("income", 2, "Pay");
  const days = plan(TODAY, 300, [
    ["2026-12-18", 900],
    ["2026-12-18", -700],
    ["2026-12-18", -600],
  ]).map((day) =>
    day.date === "2026-12-18"
      ? {
          ...day,
          events: [
            {
              name: "Pay",
              amount: "900",
              source_date: day.date,
              posted_date: day.date,
              kind: "income" as const,
            },
            {
              name: "Rent",
              amount: "-700",
              source_date: "2026-12-28",
              posted_date: day.date,
              kind: "bill" as const,
              paid_early: true,
            },
            {
              name: "Phone",
              amount: "-600",
              source_date: day.date,
              posted_date: day.date,
              kind: "bill" as const,
              paid_early: true,
            },
          ],
        }
      : day,
  );
  await mockPlan(page, days, {
    incomes: [pay],
    bills: [rent],
    overrides: [
      {
        id: 5,
        item_id: 1,
        bill_name: "Rent",
        occurrence_date: "2026-12-28",
        new_date: "2026-12-18",
        created_at: "2026-12-16T12:00:00Z",
        paid_early: true,
      },
    ],
  });
  const row = page.locator(".day-row.danger").first();
  await expect(row).toContainText("Paid early (due Dec 28)");
  await expect(row).toContainText("Paid");
  await row.click();
  const details = page.getByRole("dialog");
  await expect(details).toContainText("Pay: $900");
  await expect(details).toContainText("Rent: -$700Paid early (due Dec 28)");
  await expect(details).toContainText("Phone: -$600Paid");
  await expect(details.getByRole("button", { name: /I paid this early/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // A mark is not a move from a suggestion.
  await expect(page.getByRole("region", { name: "Paid early" })).toContainText(
    "Rent: Paid early, was due Dec 28",
  );
  await expect(page.getByText(/Change applied to your plan/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Undo change/ })).toHaveCount(0);
});

test("on a narrow screen the form fits and its buttons are big enough to tap", async ({ page }) => {
  const days = plan(TODAY, 300, [["2026-12-18", -700]]).map((day) =>
    day.date === "2026-12-18"
      ? {
          ...day,
          events: [
            {
              name: "Rent",
              amount: "-700",
              source_date: day.date,
              posted_date: day.date,
              kind: "bill" as const,
            },
          ],
        }
      : day,
  );
  await mockPlan(page, days, { bills: [item("bill", 1, "Rent")] });
  // As wide as a 1280 pixel window at 400% zoom.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator(".day-row.danger").first().click();
  const details = page.getByRole("dialog");
  const mark = details.getByRole("button", { name: "I paid this early: Rent" });
  expect(Math.round((await mark.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  await mark.click();
  const form = details.getByRole("form", { name: "When did you pay Rent?" });
  await expect(form.getByLabel("Date paid")).toHaveValue(TODAY);
  for (const part of [
    form.getByLabel("Date paid"),
    form.getByRole("button", { name: "Cancel" }),
    form.getByRole("button", { name: "Save" }),
  ]) {
    await part.scrollIntoViewIfNeeded();
    expect(Math.round((await part.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  }
  // Nothing sticks out of the day details.
  const overflows = await details
    .locator(".detail-panel")
    .evaluate((panel) => panel.scrollWidth > panel.clientWidth + 1);
  expect(overflows).toBe(false);
});
