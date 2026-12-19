import { expect, type Page } from "@playwright/test";
import type { Optimization, Override, ProjectedDay, SavedItem } from "../../src/api";
import type { plan } from "./plans";

type Days = (ReturnType<typeof plan>[number] & { events?: ProjectedDay["events"] })[];
export type Answers = {
  days: Days;
  cushion: string;
  /** Left out by a server that does not know about it yet. */
  day_complete?: boolean;
  incomes: SavedItem[];
  bills: SavedItem[];
  moves: Optimization["moves"];
  overrides: Override[];
};

/** A saved bill or pay. Anything not given is the usual value. */
export const item = (
  kind: "income" | "bill",
  item_id: number,
  name: string,
  changes: Partial<SavedItem> = {},
): SavedItem => ({
  item_id,
  kind,
  name,
  amount: "400",
  variance_pct: "0",
  enabled: true,
  recurrence: {
    kind: "ONCE",
    anchor: "2026-12-28",
    day_of_month: null,
    second_day_of_month: null,
  },
  ...(kind === "bill" ? { flexibility: "FIXED" as const } : {}),
  ...changes,
});

/**
 * Shows a plan with exact dates and amounts on December 16, 2026. The answers are made up here, so it needs no
 * account and does not count toward the server's limits. Change `answers` to change the next load.
 * `sent` lists what the page saved.
 */
export async function mockPlan(page: Page, days: Days, rest: Partial<Answers> = {}) {
  const answers: Answers = {
    days,
    cushion: "0",
    day_complete: false,
    incomes: [],
    bills: [],
    moves: [],
    overrides: [],
    ...rest,
  };
  const sent: { method: string; path: string; body: unknown }[] = [];
  const read: Record<string, () => unknown> = {
    "": () => ({
      id: 1,
      starting_balance: "0",
      as_of: answers.days[0].date,
      cushion: answers.cushion,
      day_complete: answers.day_complete,
    }),
    "/projection": (): ProjectedDay[] =>
      answers.days.map((day) => ({ opening_balance: "0", events: [], ...day })),
    "/incomes": () => answers.incomes,
    "/bills": () => answers.bills,
    "/overrides": () => answers.overrides,
    "/optimization": () => {
      const balances = answers.days.map((day) => Number(day.closing_balance));
      return {
        moves: answers.moves,
        before_min_balance: Math.min(...balances).toFixed(2),
        before_negative_days: balances.filter((balance) => balance < 0).length,
        // The totals for all moves together. The page must not show them beside one move.
        after_min_balance: "7777",
        after_negative_days: 77,
        recommendation: "Every move at once",
      };
    },
  };
  await page.unrouteAll();
  await page.route("**/api/v1/accounts/1**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/accounts/1", "");
    if (request.method() !== "GET")
      sent.push({ method: request.method(), path, body: request.postDataJSON() });
    if (request.method() === "PUT" && !path && answers.day_complete !== undefined)
      answers.day_complete = (request.postDataJSON() as Answers).day_complete;
    return route.fulfill({
      json: request.method() === "GET" ? read[path]() : { id: 9 },
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.clock.setFixedTime(new Date(2026, 11, 16, 12));
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("cashflow-access-token", "made-up");
    localStorage.setItem("cashflow-account-id", "1");
  });
  await page.reload();
  await expect(page.getByRole("region", { name: "Safe to spend today" })).toBeVisible();
  return { answers, sent };
}
