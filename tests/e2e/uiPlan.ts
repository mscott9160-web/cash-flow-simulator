import type { Page } from "@playwright/test";
import { item, mockPlan } from "./mockPlan";
import { plan, TODAY } from "./plans";

/*
 * One made-up plan for the screenshot, accessibility and large-text checks. mockPlan answers every
 * request and fixes the clock on December 16, 2026, so the screens are the same on every run.
 * It dips below zero before payday, so the warning, the suggestion and the chart's zone all show.
 * Rent is due on Saturday, December 26, so it is paid on the next business day, Monday the 28th.
 */
const events: [string, number, string, "income" | "bill", due?: string][] = [
  ["2026-12-18", -60, "Phone", "bill"],
  ["2026-12-28", -700, "Rent", "bill", "2026-12-26"],
  ["2026-12-30", -400, "Card payment", "bill"],
  ["2027-01-04", 900, "Paycheck", "income"],
  ["2027-01-18", 900, "Paycheck", "income"],
];

const days = plan(
  TODAY,
  1000,
  events.map(([date, amount]) => [date, amount]),
).map((day) => ({
  ...day,
  events: events
    .filter(([date]) => date === day.date)
    .map(([date, amount, name, kind, due]) => ({
      name,
      amount: amount.toFixed(2), // Bills are negative, as the server sends them.
      source_date: due ?? date,
      posted_date: date,
      kind,
      item_id: kind === "bill" ? events.findIndex((event) => event[2] === name) + 1 : null,
    })),
}));

const monthly = (anchor: string) => ({
  kind: "MONTHLY" as const,
  anchor,
  day_of_month: Number(anchor.slice(8)),
  second_day_of_month: null,
});

export const UI_PLAN = {
  days,
  cushion: "100",
  incomes: [
    item("income", 4, "Paycheck", {
      amount: "900",
      recurrence: {
        kind: "BIWEEKLY",
        anchor: "2027-01-04",
        day_of_month: null,
        second_day_of_month: null,
      },
    }),
  ],
  bills: [
    item("bill", 1, "Phone", { amount: "60", recurrence: monthly("2026-12-18") }),
    item("bill", 2, "Rent", { amount: "700", recurrence: monthly("2026-12-26") }),
    item("bill", 3, "Card payment", {
      amount: "400",
      flexibility: "FLEXIBLE",
      recurrence: {
        kind: "ONCE",
        anchor: "2026-12-30",
        day_of_month: null,
        second_day_of_month: null,
      },
    }),
  ],
  moves: [
    {
      item_id: 3,
      bill_name: "Card payment",
      original_date: "2026-12-30",
      new_date: "2027-01-04",
      after_min_balance: "240",
      after_negative_days: 0,
    },
  ],
};

export const TABS = ["Projection", "Income", "Bills", "How it works", "Settings"] as const;
export type Tab = (typeof TABS)[number];

/** Opens the made-up plan, in a theme when one is given. */
export async function openUiPlan(page: Page, theme?: string) {
  if (theme)
    await page.addInitScript((saved) => localStorage.setItem("cashflow-theme", saved), theme);
  return mockPlan(page, UI_PLAN.days, UI_PLAN);
}

export async function openTab(page: Page, tab: Tab) {
  await page.getByRole("button", { name: tab, exact: true }).click();
  await page.getByRole("heading", { name: tab, exact: true }).waitFor();
}
