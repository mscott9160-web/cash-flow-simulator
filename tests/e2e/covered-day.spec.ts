import { expect, test, type Page } from "@playwright/test";
import { item, mockPlan } from "./mockPlan";
import { press } from "./mockSetup";
import { plan, rent, TODAY } from "./plans";

const NOT_SAVED = "Your answer about that day was not saved. Try again in a few minutes.";
const bill = item("bill", 1, "Rent", { flexibility: "FLEXIBLE" });
const move = {
  item_id: 1,
  bill_name: "Rent",
  original_date: TODAY,
  new_date: "2026-12-21",
  after_min_balance: "10",
  after_negative_days: 0,
};
const moved = {
  id: 1,
  item_id: 1,
  bill_name: "Rent",
  occurrence_date: TODAY,
  new_date: "2026-12-21",
  created_at: "",
};
const banner = (page: Page) => page.locator(".error-notice").getByRole("alert");

test("an answer the server did not keep is not called saved", async ({ page }) => {
  const { answers, sent } = await mockPlan(page, plan(TODAY, 500, [rent]), {
    bills: [bill],
    day_complete: undefined, // A server from before this question.
  });
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Save balance" });
  await press(page, "Update balance");
  await expect(dialog.getByLabel("Current balance")).not.toHaveAttribute("placeholder");
  await dialog.getByLabel("Current balance").fill("120");
  await dialog.getByLabel("Yes, or nothing was due").check();
  await save.click();
  await expect(dialog.getByRole("alert")).toHaveText(NOT_SAVED);
  await expect(save).toBeFocused();
  await expect(dialog.getByLabel("Current balance")).toHaveValue("120");
  await expect(page.getByText("Balance updated")).toHaveCount(0);

  // A server that knows the question, but kept the other answer.
  answers.day_complete = false;
  await page.route("**/accounts/1", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ json: { id: 1 }, headers: { "Access-Control-Allow-Origin": "*" } })
      : route.fallback(),
  );
  await save.click();
  await expect(save).toBeEnabled();
  await expect(dialog.getByRole("alert")).toHaveText(NOT_SAVED);
  await page.unroute("**/accounts/1");

  // Nobody can tell, so nothing is called saved.
  await mockPlan(page, plan(TODAY, 500, [rent]), { bills: [bill] });
  await press(page, "Update balance");
  await dialog.getByLabel("Current balance").fill("120");
  await dialog.getByLabel("Yes, or nothing was due").check();
  await page.route("**/accounts/1", (route) =>
    route.request().method() === "GET" ? route.abort() : route.fallback(),
  );
  await save.click();
  await expect(banner(page)).toHaveText(
    "Your balance was saved, but the new projection could not be loaded.",
  );
  await expect(page.getByText("Balance updated")).toHaveCount(0);
  await page.unroute("**/accounts/1");

  await press(page, "Update balance");
  await dialog.getByLabel("Current balance").fill("120");
  await dialog.getByLabel("Yes, or nothing was due").check();
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Balance updated").first()).toBeVisible();
  expect(sent.length).toBe(1); // The second try was answered by the test itself.
});

test("undoing a move says when the balance already includes that day", async ({ page }) => {
  const days = plan(TODAY, 500, []);
  const { answers } = await mockPlan(page, days, {
    bills: [bill],
    overrides: [moved],
    day_complete: true,
  });
  const note =
    "Rent is back on Dec 16. Your balance already includes that day, so it is not counted again.";
  answers.overrides = [];
  await page.getByRole("button", { name: "Undo change" }).first().click();
  await expect(page.locator(".notice", { hasText: note })).toBeVisible();
  await expect(page.locator(".notice", { hasText: note })).toBeFocused();
  await expect(page.locator(".notice", { hasText: note })).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".content > [role=status]")).toHaveText("No days below $0");

  // The same for a day before the balance date, whatever the answer was.
  answers.day_complete = false;
  answers.overrides = [{ ...moved, occurrence_date: "2026-12-11" }];
  await page.reload();
  await expect(page.getByText(note)).toHaveCount(0);
  answers.overrides = [];
  await page.getByRole("button", { name: "Undo change" }).first().click();
  await expect(page.getByText(note.replace("Dec 16", "Dec 11"))).toBeFocused();

  // It is about the last thing that was done.
  answers.day_complete = false;
  answers.overrides = [moved];
  await press(page, "Bills");
  await press(page, "Pause Rent");
  await expect(page.getByText(/^Rent is back/)).toHaveCount(0);
  await press(page, "Projection");

  // Counted again on a day that is not finished, so there is nothing to explain.
  const event = {
    name: "Rent",
    amount: "-400",
    source_date: TODAY,
    posted_date: TODAY,
    kind: "bill" as const,
  };
  answers.overrides = [];
  answers.days = days.map((day) => (day.date === TODAY ? { ...day, events: [event] } : day));
  await page.getByRole("button", { name: "Undo change" }).first().click();
  await expect(page.getByRole("button", { name: "Undo change" })).toHaveCount(0);
  await expect(page.getByText(/^Rent is back/)).toHaveCount(0);
});

test("a suggestion the server refuses goes away, and the reason stays", async ({ page }) => {
  const { answers } = await mockPlan(page, plan(TODAY, 100, [[TODAY, -200]]), {
    bills: [bill],
    moves: [move],
  });
  const reason = "Your balance already includes everything paid on that day. Pick a later day.";
  await page.route("**/overrides", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 422,
          json: { detail: reason },
          headers: { "Access-Control-Allow-Origin": "*" },
        })
      : route.fallback(),
  );
  answers.moves = [];
  await page.getByRole("button", { name: "Apply this change" }).first().click();
  await expect(banner(page)).toHaveText(`Could not move Rent to Dec 21. ${reason}`);
  await expect(page.getByRole("button", { name: "Apply this change" })).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Your plan goes below $0 on Dec 16" }),
  ).toBeFocused();
  await expect(banner(page)).toHaveText(`Could not move Rent to Dec 21. ${reason}`);

  // Without an answer, there is no reason to give.
  answers.moves = [move];
  await press(page, "Retry loading account data");
  await expect(banner(page)).toHaveCount(0);
  await page.unroute("**/overrides");
  await page.route("**/overrides", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  await page.getByRole("button", { name: "Apply this change" }).first().click();
  await expect(banner(page)).toHaveText(
    "Could not apply this change. Check your connection and try again.",
  );
});

test("an old suggestion cannot be applied while or after a new balance is loading", async ({
  page,
}) => {
  const days = plan(TODAY, 100, [[TODAY, -200]]);
  const { answers } = await mockPlan(page, days, { bills: [bill], moves: [move] });
  const apply = page.getByRole("button", { name: "Apply this change" });
  const dialog = page.getByRole("dialog");
  const states = () =>
    apply.evaluateAll((all) => all.map((button) => (button as HTMLButtonElement).disabled));
  async function updateBalance() {
    await press(page, "Update balance");
    await dialog.getByLabel("Current balance").fill("120");
    await dialog.getByLabel("Yes, or nothing was due").check();
    await dialog.getByRole("button", { name: "Save balance" }).click();
  }
  expect(await states()).toEqual([false, false]);

  // While the new plan is loading, and after that failed.
  let finish = () => {};
  const held = new Promise<void>((resolve) => (finish = resolve));
  await page.route("**/optimization?*", async (route) => {
    await held;
    await route.abort();
  });
  await updateBalance();
  await expect(dialog).toHaveCount(0);
  expect(await states()).toEqual([true, true]);
  finish();
  await expect(banner(page)).toContainText("could not be loaded");
  await expect(page.getByRole("button", { name: "Retry loading account data" })).toBeEnabled();
  expect(await states()).toEqual([true, true]);
  await page.unroute("**/optimization?*");
  await press(page, "Retry loading account data");
  await expect(banner(page)).toHaveCount(0);
  expect(await states()).toEqual([false, false]);

  // The balance was saved, but nothing after that arrives.
  await page.route("**/accounts/1", (route) =>
    route.request().method() === "GET" ? route.abort() : route.fallback(),
  );
  await updateBalance();
  await expect(banner(page)).toContainText("Your balance was saved, but");
  expect(await states()).toEqual([true, true]);
  await page.unroute("**/accounts/1");
  await press(page, "Retry loading account data");
  await expect(banner(page)).toHaveCount(0);

  // Only the reply was lost, so the suggestions are loaded again behind the form.
  answers.moves = [];
  await page.route("**/accounts/1", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.fallback(),
  );
  await updateBalance();
  await expect(dialog.getByRole("alert")).toContainText("Could not save.");
  await page.keyboard.press("Escape");
  await expect(apply).toHaveCount(0);
});
