import { expect, test, type Page } from "@playwright/test";
import { item, mockPlan } from "./mockPlan";
import { plan, TODAY } from "./plans";
import { localOnly, signUp, startPlan } from "./start";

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
  localOnly();
  await signUp(page, `paid-early-${crypto.randomUUID()}@example.com`);
  const due = await day(page, 10);
  // More than the balance, so its day is below zero and opens from the list.
  await startPlan(page, "100", undefined, { name: "Phone", amount: "500", date: due.value });
  const today = await day(page, 0);
  const days = await Promise.all([10, 11, 12, 13, 14, 15].map((offset) => day(page, offset)));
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
  // A fixed bill due on a weekend is counted on the next working day, which can also be chosen.
  const latest = (await date.getAttribute("max"))!;
  const counted = days.find((offset) => offset.value === latest)!;
  expect(counted).toBeDefined();
  await expect(form).toContainText(
    `Due ${due.shown}${latest === due.value ? "" : `, counted on ${counted.shown}`}. You can pick up to 31 days early.`,
  );

  // The server's reasons are shown in the form.
  await date.fill((await day(page, 10 - 32)).value);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("alert")).toHaveText("You can mark a payment up to 31 days early.");
  await expect(date).toHaveAttribute("aria-invalid", "true");
  await date.fill(days[days.indexOf(counted) + 1].value);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("alert")).toHaveText(
    "Pick a date on or before the day this payment is counted.",
  );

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

const bill = (name: string, amount: number, date: string, changes = {}) => ({
  name,
  amount: String(amount),
  source_date: date,
  posted_date: date,
  kind: "bill" as const,
  ...changes,
});

test("two bills with one name on a day each have their own button and form", async ({ page }) => {
  const days = plan(TODAY, 300, [["2026-12-18", -1000]]).map((day) =>
    day.date === "2026-12-18"
      ? {
          ...day,
          events: [
            bill("Rent", -700, day.date, { item_id: 1 }),
            bill("Rent", -300, day.date, { item_id: 2 }),
          ],
        }
      : day,
  );
  const { sent } = await mockPlan(page, days, {
    bills: [item("bill", 1, "Rent"), item("bill", 2, "Rent", { amount: "300" })],
  });
  await page.locator(".day-row.danger").first().click();
  const details = page.getByRole("dialog");
  const big = details.getByRole("button", { name: "I paid this early: Rent, -$700" });
  const small = details.getByRole("button", { name: "I paid this early: Rent, -$300" });
  await small.click();
  await expect(details.getByRole("form")).toHaveCount(1);
  await expect(big).toBeDisabled(); // One form at a time.
  await details.getByRole("button", { name: "Cancel" }).click();
  await expect(small).toBeFocused();

  await small.click();
  await details.getByLabel("Date paid").fill("2026-12-17");
  await details.getByRole("button", { name: "Save" }).click();
  await expect(details.locator(".paid-notice")).toHaveText(
    "Rent, due Dec 18, marked paid on Dec 17.",
  );
  // Sent for the second bill, by its id, not the first one with that name.
  expect(sent.filter((request) => request.method === "POST")).toEqual([
    {
      method: "POST",
      path: "/bills/2/paid-early",
      body: { due_date: "2026-12-18", paid_date: "2026-12-17" },
    },
  ]);
});

test("a fixed bill due on a weekend can be marked up to the day it is counted", async ({
  page,
}) => {
  // Due Saturday the 19th, counted on Monday the 21st.
  const days = plan(TODAY, 300, [["2026-12-21", -700]]).map((day) =>
    day.date === "2026-12-21"
      ? {
          ...day,
          events: [bill("Rent", -700, "2026-12-19", { posted_date: day.date, item_id: 1 })],
        }
      : day,
  );
  await mockPlan(page, days, { bills: [item("bill", 1, "Rent")] });
  await page.locator(".day-row.danger").first().click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "I paid this early: Rent" }).click();
  const form = details.getByRole("form", { name: "When did you pay Rent?" });
  await expect(form.getByLabel("Date paid")).toHaveAttribute("max", "2026-12-21");
  await expect(form).toContainText(
    "Due Dec 19, counted on Dec 21. You can pick up to 31 days early.",
  );
});

test("new dates for a bill remove its paid-early mark, and the form says so first", async ({
  page,
}) => {
  localOnly();
  await signUp(page, `paid-early-edit-${crypto.randomUUID()}@example.com`);
  const due = await day(page, 10);
  await startPlan(page, "100", undefined, { name: "Phone", amount: "500", date: due.value });
  await page.getByRole("button", { name: /View all days/ }).click();
  await page.locator(".day-list .day-row.danger").first().click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "I paid this early: Phone" }).click();
  await details.getByLabel("Date paid").fill((await day(page, 2)).value);
  await details.getByRole("button", { name: "Save" }).click();
  await expect(details.locator(".paid-notice")).toBeVisible();
  await page.keyboard.press("Escape");
  const marks = page.getByRole("region", { name: "Paid early" });
  await expect(marks).toContainText("Phone: Paid early");

  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await page.getByRole("button", { name: "Edit Phone" }).click();
  const form = page.locator("form.item-form");
  const warning = form.locator(".marks-warning");
  await expect(warning).toHaveText("");
  await form.getByLabel("Name").fill("Phone plan"); // Not a date, so no warning.
  await expect(warning).toHaveText("");
  await form.getByLabel("First date").fill((await day(page, 12)).value);
  await expect(warning).toHaveText(
    "This bill has 1 payment marked paid early. If the new dates no longer include that payment, the mark is removed — mark it again after saving if you need to.",
  );
  await expect(warning).toHaveAttribute("role", "status");
  await form.getByLabel("First date").fill(due.value); // Back as it was.
  await expect(warning).toHaveText("");
  await form.getByLabel("First date").fill((await day(page, 12)).value);
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole("button", { name: "Projection", exact: true }).click();
  await expect(marks).toHaveCount(0);
  await expect(page.locator(".day-row").filter({ hasText: "Phone plan" })).not.toContainText(
    "Paid early",
  );
});

test("the Week view tags a bill paid early, and its day opens with the paid-early controls", async ({
  page,
}) => {
  const days = plan(TODAY, 300, [["2026-12-18", -760]]).map((day) =>
    day.date === "2026-12-18"
      ? {
          ...day,
          events: [
            bill("Rent", -700, "2026-12-28", {
              posted_date: day.date,
              item_id: 1,
              paid_early: true,
            }),
            bill("Phone", -60, day.date, { item_id: 2 }),
          ],
        }
      : day,
  );
  await mockPlan(page, days, {
    bills: [item("bill", 1, "Rent"), item("bill", 2, "Phone", { amount: "60" })],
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
  const activity = page.locator("section.activity");
  await activity
    .getByRole("group", { name: "Show days as" })
    .getByRole("button", { name: "Week" })
    .click();
  const row = activity.getByRole("button", {
    name: "Friday, December 18: -$460, below zero, 2 bills. Rent −$700, Paid early (due Dec 28), Phone −$60",
    exact: true,
  });
  await expect(row.locator(".week-item")).toHaveText([
    "Rent −$700Paid early (due Dec 28)",
    "Phone −$60",
  ]);
  await expect(row.locator(".paid-tag")).toHaveText(["Paid early (due Dec 28)"]);

  // Its day says the same as from the list: the tag, a button only for the bill not marked yet.
  await row.click();
  const details = page.getByRole("dialog");
  await expect(details).toContainText("Rent: -$700Paid early (due Dec 28)");
  await expect(details.getByRole("button", { name: /I paid this early: Rent/ })).toHaveCount(0);
  const mark = details.getByRole("button", { name: "I paid this early: Phone" });
  await mark.click();
  const form = details.getByRole("form", { name: "When did you pay Phone?" });
  await expect(form.getByLabel("Date paid")).toBeFocused();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(mark).toBeFocused();
  await page.keyboard.press("Escape");
  // The mark can still be undone from the Week view's page.
  await expect(
    page
      .getByRole("region", { name: "Paid early" })
      .getByRole("button", { name: "Undo Rent, Paid early, was due Dec 28" }),
  ).toBeVisible();

  // At 320 pixels wide and twice the text size, the tag wraps inside the row instead of running out of it.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  await row.scrollIntoViewIfNeeded();
  const outside = await row.evaluate((element) => {
    const outer = element.getBoundingClientRect();
    return [...element.querySelectorAll(".week-item, .paid-tag")].filter((part) => {
      const inner = part.getBoundingClientRect();
      return inner.right > outer.right + 1 || inner.bottom > outer.bottom + 1;
    }).length;
  });
  expect(outside).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("paid on the balance date, the form asks whether the balance already includes it", async ({
  page,
}) => {
  const days = plan(TODAY, 300, [["2026-12-18", -700]]).map((day, index) => ({
    ...day,
    ...(index === 0 ? { opening_balance: "300" } : {}),
    ...(day.date === "2026-12-18"
      ? { events: [bill("Rent", -700, day.date, { item_id: 1 })] }
      : {}),
  }));
  const { sent } = await mockPlan(page, days, { bills: [item("bill", 1, "Rent")] });
  const saved = () => sent.filter((request) => request.method === "POST").map(({ body }) => body);
  await page.locator(".day-row.danger").first().click();
  const details = page.getByRole("dialog");
  const mark = details.getByRole("button", { name: "I paid this early: Rent" });
  await mark.click();
  const form = details.getByRole("form", { name: "When did you pay Rent?" });
  const date = form.getByLabel("Date paid");
  const question = form.getByRole("group", {
    name: "Is this payment already in your balance of $300?",
  });
  const yes = question.getByRole("radio", { name: "Yes" });
  const no = question.getByRole("radio", { name: "No" });
  await expect(date).toHaveValue(TODAY); // The balance date.
  await expect(question).toBeVisible();

  // It must be answered, and the keyboard is taken to the answers.
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("alert")).toHaveText("Choose yes or no.");
  await expect(yes).toBeFocused();
  await expect(yes).toHaveAttribute("aria-describedby", /unanswered/);
  for (const answer of [yes, no]) await expect(answer).toHaveAttribute("aria-invalid", "true");
  expect(saved()).toEqual([]);
  // In order: the date, the answers, then the buttons.
  await page.keyboard.press("Shift+Tab");
  await expect(date).toBeFocused();
  await no.focus();
  await page.keyboard.press("Tab");
  await expect(form.getByRole("button", { name: "Cancel" })).toBeFocused();
  // Each answer, with its words, is big enough to tap.
  for (const label of await question.locator("label").all())
    expect(Math.round((await label.boundingBox())!.height)).toBeGreaterThanOrEqual(44);

  // Another day is not asked about, and coming back asks again.
  await yes.check();
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(no).toHaveAttribute("aria-invalid", "false");
  await expect(form.getByRole("status")).toHaveText("It will not be taken off your balance again.");
  await date.fill("2026-12-17");
  await expect(question).toHaveCount(0);
  await date.fill(TODAY);
  await expect(question).toBeVisible();
  await expect(yes).not.toBeChecked();
  await expect(no).not.toBeChecked();

  // No: counted on that day, as before, and sent as before.
  await no.check();
  await expect(form.getByRole("status")).toHaveText("It will be taken off your balance on Dec 16.");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(details.locator(".paid-notice")).toHaveText(
    "Rent, due Dec 18, marked paid on Dec 16.",
  );
  expect(saved()).toEqual([{ due_date: "2026-12-18", paid_date: TODAY }]);

  // Yes: the server is told, so it is not taken off again.
  await mark.click();
  await yes.check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(details.locator(".paid-notice")).toHaveText(
    "Rent, due Dec 18, marked paid on Dec 16. It is already in your balance, so it is not taken off again.",
  );
  expect(saved()[1]).toEqual({ due_date: "2026-12-18", paid_date: TODAY, in_balance: true });
});

test("once the balance date is complete, the form does not ask", async ({ page }) => {
  const days = plan(TODAY, 300, [["2026-12-18", -700]]).map((day) =>
    day.date === "2026-12-18"
      ? { ...day, events: [bill("Rent", -700, day.date, { item_id: 1 })] }
      : day,
  );
  const { sent } = await mockPlan(page, days, {
    bills: [item("bill", 1, "Rent")],
    day_complete: true,
  });
  await page.locator(".day-row.danger").first().click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "I paid this early: Rent" }).click();
  const form = details.getByRole("form", { name: "When did you pay Rent?" });
  await expect(form.getByLabel("Date paid")).toHaveValue(TODAY);
  await expect(form.getByRole("group")).toHaveCount(0);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(details.locator(".paid-notice")).toBeVisible();
  expect(sent.filter((request) => request.method === "POST").map(({ body }) => body)).toEqual([
    { due_date: "2026-12-18", paid_date: TODAY },
  ]);
});

test("a payment already in the balance is not taken off again", async ({ page }) => {
  localOnly();
  await signUp(page, `paid-in-balance-${crypto.randomUUID()}@example.com`);
  const due = await day(page, 10);
  await startPlan(page, "100", undefined, { name: "Phone", amount: "500", date: due.value });
  const list = page.locator(".day-list");
  await page.getByRole("button", { name: /View all days/ }).click();
  await list.locator(".day-row.danger").first().click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "I paid this early: Phone" }).click();
  const form = details.getByRole("form", { name: "When did you pay Phone?" });
  await expect(form.getByLabel("Date paid")).toHaveValue((await day(page, 0)).value);
  await form
    .getByRole("group", { name: "Is this payment already in your balance of $100?" })
    .getByRole("radio", { name: "Yes" })
    .check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(details.locator(".paid-notice")).toContainText("It is already in your balance");
  await page.keyboard.press("Escape");

  // Not counted today, nor on its due date, so no day goes below zero.
  await expect(list.locator(".day-row").filter({ hasText: "Phone" })).toHaveCount(0);
  await expect(list.locator(".day-row.danger")).toHaveCount(0);
  const marks = page.getByRole("region", { name: "Paid early" });
  await expect(marks).toContainText(
    `Phone: Paid early, was due ${due.shown}, already in your balance`,
  );
});
