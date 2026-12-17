import { expect, test, type Page } from "@playwright/test";
import { base, pay, phone, plan, rent, TODAY } from "./plans";

const NOTE = "Use the full price, with tax and delivery. This counts all of it on one day.";
const ESTIMATE =
  "An estimate from your plan, not financial advice. Your saved plan has not changed.";
const old = plan("2026-12-10", 1000, [
  ["2026-12-11", -980],
  ["2026-12-14", 900],
]);

/** Shows a plan with exact dates and amounts. The answers are made up here, so it needs no account. */
async function openPlan(page: Page, days: typeof base, cushion: string, bills = true) {
  const answers: Record<string, unknown> = {
    "": { id: 1, starting_balance: "0", as_of: days[0].date, cushion },
    "/projection": days.map((day) => ({ ...day, opening_balance: "0", events: [] })),
    "/incomes": [],
    "/bills": bills
      ? [
          {
            item_id: 1,
            kind: "bill",
            name: "Rent",
            amount: "700",
            variance_pct: "0",
            enabled: true,
            recurrence: { kind: "ONCE", anchor: "2026-12-28" },
          },
        ]
      : [],
    "/overrides": [],
    "/optimization": {
      moves: [],
      before_min_balance: "0",
      after_min_balance: "0",
      before_negative_days: 0,
      after_negative_days: 0,
      recommendation: "",
    },
  };
  await page.unrouteAll();
  await page.route("**/api/v1/accounts/1**", (route) =>
    route.fulfill({
      json: answers[new URL(route.request().url()).pathname.replace("/api/v1/accounts/1", "")],
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.clock.setFixedTime(new Date(2026, 11, 16, 12));
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("cashflow-access-token", "made-up");
    localStorage.setItem("cashflow-account-id", "1");
  });
  await page.reload();
  await expect(card(page)).toBeVisible();
}

const card = (page: Page) => page.getByRole("region", { name: "Safe to spend today" });
const opener = (page: Page) => card(page).getByRole("button", { name: "What if I buy this?" });
const form = (page: Page) => page.getByRole("dialog", { name: "What if I buy this?" });
const result = (page: Page) => form(page).getByRole("status");

async function tryPurchase(page: Page, price: string, date: string) {
  await form(page).getByLabel("Price").fill(price);
  await form(page).getByLabel("Payment date").fill(date);
  await form(page).getByRole("button", { name: "Show the effect" }).click();
}

/** The whole result, word for word and in order. */
function words(
  heading: string,
  summary: string,
  lowest: [string, string],
  daysBelow: [number, number],
  safeLabel: string,
  safe: [string, string],
  oldBalance = "",
) {
  return [
    heading,
    summary,
    `Lowest balanceNow: ${lowest[0]}With this purchase: ${lowest[1]}`,
    `Days below $0Now: ${daysBelow[0]}With this purchase: ${daysBelow[1]}`,
    `${safeLabel}Now: ${safe[0]}With this purchase: ${safe[1]}`,
    oldBalance,
    ESTIMATE,
  ].join("");
}

test("every result uses the exact words", async ({ page }) => {
  await openPlan(page, base, "100");
  await opener(page).click();
  await expect(form(page)).toContainText(NOTE);
  await tryPurchase(page, "140", TODAY);
  const safe100 = "Safe to spend today, with your $100 cushion";
  await expect(result(page)).toHaveText(
    words(
      "If you paid $140 on Dec 16",
      "With this purchase, your plan would stay at or above your $100 cushion through Mar 15. The lowest balance would be $100, on Dec 28.",
      ["$240 on Dec 28", "$100 on Dec 28"],
      [0, 0],
      safe100,
      ["$140", "$0"],
    ),
  );
  await tryPurchase(page, "200", TODAY);
  await expect(result(page)).toHaveText(
    words(
      "If you paid $200 on Dec 16",
      "With this purchase, your plan would go below your $100 cushion. The lowest balance would be $40, on Dec 28.",
      ["$240 on Dec 28", "$40 on Dec 28"],
      [0, 0],
      safe100,
      ["$140", "$0"],
    ),
  );
  await tryPurchase(page, "300", TODAY);
  await expect(result(page)).toHaveText(
    words(
      "If you paid $300 on Dec 16",
      "With this purchase, your plan would go below $0. The lowest balance would be -$60, on Dec 28.",
      ["$240 on Dec 28", "-$60 on Dec 28"],
      [0, 7],
      safe100,
      ["$140", "$0"],
    ),
  );

  await openPlan(page, base, "300");
  await opener(page).click();
  await tryPurchase(page, "50", TODAY);
  await expect(result(page)).toHaveText(
    words(
      "If you paid $50 on Dec 16",
      "Your plan already goes below your $300 cushion without this purchase. With it, the lowest balance would be $190, on Dec 28.",
      ["$240 on Dec 28", "$190 on Dec 28"],
      [0, 0],
      "Safe to spend today, with your $300 cushion",
      ["$0", "$0"],
    ),
  );

  // Without a cushion, nothing mentions one.
  await openPlan(page, base, "0");
  await opener(page).click();
  await tryPurchase(page, ".99", "2027-01-04");
  await expect(result(page)).toHaveText(
    words(
      "If you paid $0.99 on Jan 4",
      "With this purchase, your plan would stay at or above $0 through Mar 15. The lowest balance would be $240, on Dec 28.",
      ["$240 on Dec 28", "$240 on Dec 28"],
      [0, 0],
      "Safe to spend today",
      ["$240", "$240"],
    ),
  );
  await expect(form(page)).not.toContainText("cushion");
  await openPlan(page, plan(TODAY, 700, [phone, rent, pay]), "0");
  await opener(page).click();
  await tryPurchase(page, "100", TODAY);
  await expect(result(page)).toHaveText(
    words(
      "If you paid $100 on Dec 16",
      "Your plan already goes below $0 without this purchase. With it, the lowest balance would be -$160, on Dec 28.",
      ["-$60 on Dec 28", "-$160 on Dec 28"],
      [7, 7],
      "Safe to spend today",
      ["$0", "$0"],
    ),
  );

  // An old balance adds a line.
  await openPlan(page, old, "100");
  await opener(page).click();
  await tryPurchase(page, "900", TODAY);
  await expect(result(page)).toHaveText(
    words(
      "If you paid $900 on Dec 16",
      "With this purchase, your plan would go below your $100 cushion. The lowest balance would be $20, on Dec 16.",
      ["$920 on Dec 16", "$20 on Dec 16"],
      [0, 0],
      safe100,
      ["$820", "$0"],
      "Based on your Dec 10 balance. If you have spent anything since then that is not in your plan, update your balance first. These numbers start today, so the lowest balance on your plan can be different.",
    ),
  );
});

test("every problem is explained beside its field", async ({ page }) => {
  await openPlan(page, base, "100");
  await opener(page).click();
  const price = form(page).getByLabel("Price");
  const date = form(page).getByLabel("Payment date");
  const alert = form(page).getByRole("alert");
  for (const [tryPrice, tryDate, field, message] of [
    ["", TODAY, price, "Enter a price above $0, such as 49.99."],
    ["0", TODAY, price, "Enter a price above $0, such as 49.99."],
    ["1200,50", TODAY, price, "Enter a price above $0, such as 49.99."],
    ["10", "", date, "Enter a date."],
    ["10", "2026-12-15", date, "Pick today or a later day."],
    ["10", "2027-03-16", date, "Your plan only reaches Mar 15. Pick that day or an earlier one."],
  ] as const) {
    await tryPurchase(page, tryPrice, tryDate);
    await expect(alert).toHaveText(message);
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(message);
    await expect(result(page)).toBeEmpty();
  }

  // Editing either field clears the message or the result at once.
  await price.fill("20");
  await expect(alert).toHaveCount(0);
  await date.fill(TODAY);
  for (const field of [price, date]) {
    await tryPurchase(page, "10", TODAY);
    await expect(result(page)).toContainText("If you paid $10 on Dec 16");
    await field.fill(field === price ? "11" : "2026-12-17");
    await expect(result(page)).toBeEmpty();
  }

  // The day can change while it is open.
  await tryPurchase(page, "10", TODAY);
  const nextDay = async (time: Date) => {
    await page.clock.setFixedTime(time);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  };
  await nextDay(new Date(2026, 11, 17, 12));
  await expect(alert).toHaveText("Pick today or a later day.");
  await nextDay(new Date(2027, 2, 16, 12));
  await expect(form(page)).toContainText("Update your balance to see this.");
  await expect(price).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(form(page)).toBeHidden();
});

test("the button needs an amount, and trying sends nothing", async ({ page }) => {
  await openPlan(page, base, "100", false);
  await expect(card(page)).toContainText("Add your bills to see this.");
  await expect(opener(page)).toHaveCount(0);
  await openPlan(page, plan("2026-09-17", 1000, []), "100");
  await expect(card(page)).toContainText("Update your balance to see this.");
  await expect(opener(page)).toHaveCount(0);

  await openPlan(page, base, "100");
  const before = await page.locator("main").innerText();
  let requests = 0;
  page.on("request", () => (requests += 1));
  await opener(page).press("Enter");
  const price = form(page).getByLabel("Price");
  await expect(price).toBeFocused();
  await page.keyboard.type("200");
  await page.keyboard.press("Enter");
  await expect(result(page)).toContainText("If you paid $200 on Dec 16");
  await expect(result(page).getByRole("heading", { level: 3 })).toBeInViewport({ ratio: 1 });
  for (let press = 0; press < 10; press += 1) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body || !!document.activeElement?.closest("dialog"),
      ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(form(page)).toBeHidden();
  await expect(opener(page)).toBeFocused();

  // It starts again each time, and a click outside closes it.
  await opener(page).click();
  await expect(price).toHaveValue("");
  await expect(form(page).getByLabel("Payment date")).toHaveValue(TODAY);
  await expect(result(page)).toBeEmpty();
  await page.mouse.click(5, 5);
  await expect(form(page)).toBeHidden();
  await expect(opener(page)).toBeFocused();
  expect(requests).toBe(0);
  expect(await page.locator("main").innerText()).toBe(before);
  await page.getByRole("button", { name: "Assumptions", exact: true }).click();
  await expect(
    page.getByText(
      "What if I buy this? counts a purchase on the day you pick, even on a weekend, and never changes your plan.",
    ),
  ).toBeVisible();
});

test("nothing scrolls sideways on a small screen, and the result comes into view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 400 });
  await openPlan(page, plan("2026-12-10", 999_999_999_999.99, []), "888888888888.88");
  await opener(page).click();
  // With Enter, because a click would scroll the dialog by itself.
  await form(page).getByLabel("Price").fill("777777777777.77");
  await page.keyboard.press("Enter");
  await expect(result(page).getByRole("heading", { level: 3 })).toBeInViewport({ ratio: 1 });
  const overflow = await form(page).evaluate((dialog) =>
    [document.documentElement, dialog, dialog.querySelector("form")!].map(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  );
  expect(overflow).toEqual([0, 0, 0]);
  await result(page).getByText(ESTIMATE).scrollIntoViewIfNeeded();
  await expect(result(page).getByText(ESTIMATE)).toBeInViewport({ ratio: 1 });
});
