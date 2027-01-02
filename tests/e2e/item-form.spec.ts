import { expect, test, type Page } from "@playwright/test";
import type { SavedItem } from "../../src/api";
import { item, mockPlan } from "./mockPlan";
import { base, plan, rent, TODAY } from "./plans";

const twice = (first: number | null, second: number | null): Partial<SavedItem> => ({
  recurrence: {
    kind: "SEMI_MONTHLY",
    anchor: TODAY,
    day_of_month: first,
    second_day_of_month: second,
  },
});
const form = (page: Page) => page.locator("form.item-form");
const save = (page: Page) => form(page).getByRole("button", { name: /^Save/ });
const row = (page: Page, name: string) => page.locator(".saved-item", { hasText: name });

async function openList(page: Page, list: "Income" | "Bills") {
  await page.getByRole("button", { name: list, exact: true }).click();
}

test("twice a month needs two days that work in every month", async ({ page }) => {
  const { sent } = await mockPlan(page, base);
  await page.getByRole("button", { name: /Add item/ }).click();
  await form(page).getByRole("button", { name: "Income", exact: true }).click();
  await form(page).getByLabel("Name").fill("Paycheck");
  await form(page).getByLabel("Amount").fill("900");
  await expect(form(page).getByLabel("First day")).toHaveCount(0);
  await form(page).getByLabel("Recurrence").selectOption({ label: "Twice a month" });
  await expect(form(page).getByLabel("First date")).toHaveCount(0);
  await form(page).getByLabel("Start counting from").fill(TODAY);
  const days = [form(page).getByLabel("First day"), form(page).getByLabel("Second day")];
  for (const list of days) {
    await expect(list).toHaveValue("");
    await expect(list.locator("option")).toHaveCount(32);
    await expect(list.locator("option").first()).toHaveText("Choose a day");
    await expect(list.locator("option").nth(1)).toHaveText("1st");
    await expect(list.locator("option").last()).toHaveText("Last day of the month");
    await expect(list).toHaveAccessibleDescription("In a shorter month, we use the last day.");
  }

  const alert = form(page).getByRole("alert");
  const apart =
    "Choose days that are further apart. In February, these would fall on the same day.";
  for (const [first, second, problem, wrong] of [
    ["", "", "Choose both days.", [true, true]],
    ["5th", "", "Choose both days.", [false, true]],
    ["", "20th", "Choose both days.", [true, false]],
    ["5th", "5th", "Choose two different days.", [true, true]],
    ["28th", "Last day of the month", apart, [true, true]],
    ["30th", "Last day of the month", apart, [true, true]],
  ] as const) {
    await days[0].selectOption({ label: first || "Choose a day" });
    await days[1].selectOption({ label: second || "Choose a day" });
    await expect(alert).toHaveCount(0); // Changing a day clears the last message.
    await save(page).click();
    await expect(alert).toHaveText(problem);
    for (const [index, list] of days.entries())
      await expect(list).toHaveAttribute("aria-invalid", String(wrong[index]));
    await expect(days[wrong.indexOf(true)]).toBeFocused();
    await expect(days[0]).toHaveAccessibleDescription(
      `In a shorter month, we use the last day. ${problem}`,
    );
  }
  expect(sent).toEqual([]);

  // The earlier day is saved first, and the date is sent as it was chosen, even on a weekend.
  await days[0].selectOption({ label: "Last day of the month" });
  await days[1].selectOption({ label: "27th" });
  await form(page).getByLabel("Start counting from").fill("2026-12-19");
  await save(page).click();
  await expect(form(page)).toHaveCount(0);
  expect(sent).toEqual([
    {
      method: "POST",
      path: "/incomes",
      body: {
        name: "Paycheck",
        amount: "900",
        recurrence: {
          kind: "SEMI_MONTHLY",
          anchor: "2026-12-19",
          day_of_month: 27,
          second_day_of_month: 31,
        },
      },
    },
  ]);
});

test("an item without its days asks for them until they are saved", async ({ page }) => {
  const paycheck = item("income", 1, "Paycheck", twice(null, null));
  const paused = item("bill", 2, "Gym", { ...twice(null, null), enabled: false });
  const chosen = item("bill", 3, "Loan", twice(5, 31));
  const { answers, sent } = await mockPlan(page, base, {
    incomes: [paycheck],
    bills: [paused, chosen],
  });
  const notices = page.locator(".days-notice");
  await expect(notices).toHaveText([
    "Check the days for Paycheck. You have not chosen them yet, so we are using the 1st and 15th.Choose days",
  ]);
  const missing = "Days not chosen. Using the 1st and 15th.";
  await openList(page, "Income");
  await expect(row(page, "Paycheck")).toContainText(`Twice a month · Dec 16${missing}`);
  await openList(page, "Bills");
  await expect(row(page, "Gym")).toContainText(missing);
  await expect(row(page, "Loan")).toContainText("Twice a month, 5th and last day · Dec 16");
  await expect(row(page, "Loan")).not.toContainText(/move/i); // A fixed bill says nothing about moving.
  await expect(row(page, "Loan")).not.toContainText("Days not chosen");

  // Chosen days are shown again. Switching to monthly sends none of them.
  await page.getByRole("button", { name: "Edit Loan" }).click();
  await expect(form(page).getByLabel("First day")).toHaveValue("5");
  await expect(form(page).getByLabel("Second day")).toHaveValue("31");
  await form(page).getByLabel("Recurrence").selectOption({ label: "Monthly" });
  await form(page).getByLabel("First date").fill("2026-12-20");
  await save(page).click();
  await expect(form(page)).toHaveCount(0);
  expect(sent.pop()).toMatchObject({
    method: "PUT",
    path: "/bills/3",
    body: {
      recurrence: {
        kind: "MONTHLY",
        anchor: "2026-12-20",
        day_of_month: null,
        second_day_of_month: null,
      },
    },
  });

  // The 1st and 15th are not filled in, but choosing them is enough.
  await page.getByRole("button", { name: "Projection", exact: true }).click();
  await page.getByRole("button", { name: "Choose days for Paycheck" }).press("Enter");
  await expect(form(page).getByLabel("First day")).toHaveValue("");
  await expect(form(page).getByLabel("Second day")).toHaveValue("");
  expect(sent).toEqual([]);
  await form(page).getByLabel("First day").selectOption("15");
  await form(page).getByLabel("Second day").selectOption("1");
  answers.incomes = [{ ...paycheck, ...twice(1, 15) }];
  await save(page).press("Enter");
  await expect(notices).toHaveCount(0);
  expect(sent[0]).toMatchObject({
    method: "PUT",
    path: "/incomes/1",
    body: { recurrence: { day_of_month: 1, second_day_of_month: 15 } },
  });
  await expect(page.getByRole("complementary").getByRole("heading").first()).toBeFocused();
});

test("a bill says whether it can be paid on another day", async ({ page }) => {
  const water = item("bill", 1, "Water", { flexibility: "FLEXIBLE" });
  const card = item("bill", 2, "Card", {
    flexibility: "WINDOW",
    window_start: 15,
    window_end: 22,
  });
  const { sent } = await mockPlan(page, base, { bills: [water, card, item("bill", 3, "Rent")] });
  await openList(page, "Bills");
  // Only a bill that can move says so. Most cannot, so "Date cannot move" on every row was noise.
  for (const [name, words] of [
    ["Water", "Can move within the month"],
    ["Card", "Can move between the 15th and 22nd"],
  ]) {
    await expect(row(page, name)).toContainText("Once · Dec 28");
    await expect(row(page, name).locator(".item-moves")).toHaveText(words);
  }
  await expect(row(page, "Rent")).toContainText("Once · Dec 28");
  await expect(row(page, "Rent").locator(".item-moves")).toHaveCount(0);
  await expect(row(page, "Rent")).not.toContainText(/move/i);

  // A new bill cannot move until the person says so.
  await page.getByRole("button", { name: /Add bill/ }).click();
  const question = form(page).getByRole("group", { name: "Can this bill be paid on another day?" });
  await expect(question).toHaveAccessibleDescription(
    "We only suggest dates you say are possible. Check with the company first. A bill that cannot move and falls on a weekend or holiday is counted on the next working day.",
  );
  await expect(question.getByRole("radio")).toHaveCount(3);
  await expect(question.getByRole("radio", { name: "No, only on its date" })).toBeChecked();
  await form(page).getByLabel("Name").fill("Phone");
  await form(page).getByLabel("Amount").fill("60");
  await save(page).click();
  await expect(form(page)).toHaveCount(0);
  expect(sent.pop()!.body).toMatchObject({ name: "Phone", flexibility: "FIXED" });

  // Editing something else keeps the saved answer.
  await page.getByRole("button", { name: "Edit Water" }).click();
  await expect(
    question.getByRole("radio", { name: "Yes, any working day that month" }),
  ).toBeChecked();
  await form(page).getByLabel("Amount").fill("41");
  await save(page).click();
  await expect(form(page)).toHaveCount(0);
  expect(sent.pop()!.body).toMatchObject({ amount: "41", flexibility: "FLEXIBLE" });

  await page.getByRole("button", { name: "Edit Card" }).click();
  const earliest = form(page).getByLabel("Earliest day");
  const latest = form(page).getByLabel("Latest day");
  const problem = "Choose days from 1 to 31, with the earliest day first.";
  for (const [first, last] of [
    ["22", "15"],
    ["0", "15"],
    ["15", "32"],
    ["", "15"],
    ["1.5", "15"],
  ]) {
    await earliest.fill(first);
    await latest.fill(last);
    await expect(form(page).getByRole("alert")).toHaveCount(0);
    await save(page).click();
    await expect(form(page).getByRole("alert")).toHaveText(problem);
    await expect(earliest).toBeFocused();
    await expect(earliest).toHaveAccessibleDescription(problem);
  }
  expect(sent).toEqual([]);
  // Hidden fields never block saving.
  await question.getByRole("radio", { name: "No, only on its date" }).check();
  await expect(earliest).toHaveCount(0);
  await save(page).click();
  await expect(form(page)).toHaveCount(0);
  expect(sent.pop()!.body).toMatchObject({ flexibility: "FIXED" });
});

test("long names and every message fit on small screens", async ({ page }) => {
  const long = "W".repeat(60);
  const bill = item("bill", 1, long, { ...twice(null, null), flexibility: "FLEXIBLE" });
  await mockPlan(page, plan(TODAY, 300, [rent]), {
    bills: [bill],
    moves: [
      {
        item_id: 1,
        bill_name: long,
        original_date: "2026-12-28",
        new_date: "2026-12-31",
        after_min_balance: "-999999999999.99",
        after_negative_days: 4,
      },
    ],
  });
  const sideways = (selector: string) =>
    page.locator(selector).evaluate((element) => element.scrollWidth - element.clientWidth);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 568 });
    for (const part of ["html", ".recommendation", ".days-notice"])
      expect.soft(await sideways(part), `${part} at ${width}px`).toBe(0);
    await page.getByRole("button", { name: /^Choose days for/ }).click();
    await form(page)
      .getByRole("radio", { name: /between two days/ })
      .check();
    await save(page).click();
    await expect(form(page).getByRole("alert")).toBeInViewport({ ratio: 1 });
    expect.soft(await sideways("form.item-form"), `form at ${width}px`).toBe(0);
    // "Last day of the month" is not cut off.
    const list = (await form(page).getByLabel("Second day").boundingBox())!;
    expect.soft(list.width, `list at ${width}px`).toBeGreaterThan(180);
    await page.keyboard.press("Escape");
  }
});

test("amounts can be typed with a dollar sign and commas, and unclear ones are not sent", async ({
  page,
}) => {
  const { sent } = await mockPlan(page, base, { bills: [item("bill", 1, "Rent")] });
  const dialog = page.getByRole("dialog");
  for (const [open, label, button, typed, refused, problem] of [
    ["Update balance", "Current balance", "Save balance", "-$1,200.50", "1200,50", "balance"],
    ["Set a cushion", "Cushion", "Save cushion", "$1,200.50", "-5", "$0 or more"],
    ["Add item", "Amount", "Save and project", "1,200.50", "0", "above $0"],
  ]) {
    await page.getByRole("button", { name: open }).click();
    const name = dialog.getByLabel("Name");
    if (await name.isVisible()) await name.fill("Water");
    const box = dialog.getByLabel(label, { exact: true });
    for (const unclear of [refused, "1200,50", "1.005", "ten"]) {
      await box.fill(unclear);
      await dialog.getByRole("button", { name: button }).click();
      await expect(box).toBeFocused();
      const message = await box.evaluate((input: HTMLInputElement) => input.validationMessage);
      expect(message).toContain(problem);
    }
    expect(sent).toEqual([]);
    await box.fill(typed);
    const answer = dialog.getByLabel("Yes, or nothing was due");
    if (await answer.isVisible()) await answer.check();
    await dialog.getByRole("button", { name: button }).click();
    await expect(dialog).toHaveCount(0);
    expect(JSON.stringify(sent.pop()!.body)).toContain(
      `"${typed.startsWith("-") ? "-" : ""}1200.50"`,
    );
  }
});

test("a double-click opens a dialog, and a failed save gives the keyboard back", async ({
  page,
}) => {
  await mockPlan(page, base, { bills: [item("bill", 1, "Rent")] });
  const dialog = page.getByRole("dialog");
  await page.setViewportSize({ width: 1280, height: 1000 });
  for (const name of ["What if I buy this?", "Set a cushion", "Update balance", /Add item/]) {
    await page.getByRole("button", { name }).dblclick();
    await page.waitForTimeout(100);
    await expect(dialog).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(dialog).toHaveCount(0);
  }

  let answer = () => {};
  await page.route("**/api/v1/accounts/1/**", async (route) => {
    if (route.request().method() === "GET") return route.fallback();
    await new Promise<void>((done) => (answer = done));
    await route.fulfill({
      status: 500,
      json: { detail: "Synthetic failure" },
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await openList(page, "Bills");
  await page.getByRole("button", { name: "Edit Rent" }).click();
  // Someone who saved from a field stays in that field.
  for (const start of [save(page), form(page).getByLabel("Name")]) {
    const request = page.waitForRequest((sent) => sent.method() === "PUT");
    await start.press("Enter");
    await request;
    await expect(form(page).getByRole("button", { name: "Saving…" })).toBeDisabled();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    answer();
    await expect(dialog.getByRole("alert")).toHaveText("Synthetic failure");
    await expect(start).toBeFocused();
  }
});

test("a very large balance does not widen the page", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const balance of [111_111_111_111.11, -999_999_999_999.99]) {
    await mockPlan(page, plan(TODAY, balance, []));
    for (const part of ["html", ".activity"])
      expect
        .soft(
          await page.locator(part).evaluate((element) => element.scrollWidth - element.clientWidth),
          `${part} with ${balance}`,
        )
        .toBe(0);
    const row = (await page.locator(".day-balance").first().boundingBox())!;
    expect(row.x + row.width).toBeLessThanOrEqual(320 - 18);
  }
});
