import { expect, type Page } from "@playwright/test";
import type { SavedItem } from "../../src/api";
import { item } from "./mockPlan";
import { plan, TODAY } from "./plans";

type Saved = { method: string; path: string; body: Record<string, unknown> };
/** What happens to the next save: it is lost on the way there or on the way back, or it is refused. */
type Trouble = "lost" | "reply lost" | { status: number; detail?: string; saved?: boolean };

/**
 * Someone who signed up on December 16, 2026 and has no plan yet. The server here is made up and remembers what is
 * saved, so setup can be stopped and continued without counting toward the real server's limits.
 */
export async function mockSetup(page: Page) {
  const state = {
    days: plan(TODAY, 620, []),
    items: [] as SavedItem[],
    sent: [] as Saved[],
    loads: 0,
    accounts: 0,
    trouble: undefined as Trouble | undefined,
    /** When set, the next save waits for it. */
    wait: undefined as Promise<void> | undefined,
    loadFails: false,
    listsFail: false,
    planCheckFails: false,
    planChecks: 0,
  };
  await page.route("**/api/v1/users/me", (route) => {
    state.planChecks += 1;
    // An older server does not know this question. That must not be read as "no plan".
    const failed = state.planCheckFails;
    return route.fulfill({
      status: failed ? 404 : 200,
      json: failed ? { detail: "Not Found" } : { account_id: state.accounts ? 1 : null },
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.route("**/api/v1/accounts**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/accounts", "");
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (request.method() === "GET") {
      const part = path.replace("/1", "").slice(1);
      if (part === "projection") state.loads += 1;
      if (part === "projection" && state.loadFails) return route.abort();
      if (/incomes|bills/.test(part) && state.listsFail) return route.abort();
      const kind = { incomes: "income", bills: "bill" }[part];
      const balances = state.days.map((day) => Number(day.closing_balance));
      const json = kind
        ? state.items.filter((saved) => saved.kind === kind)
        : {
            "": { id: 1, starting_balance: "620", as_of: TODAY, cushion: "0", day_complete: false },
            overrides: [],
            projection: state.days.map((day) => ({ ...day, opening_balance: "620", events: [] })),
            optimization: {
              moves: [],
              before_min_balance: String(Math.min(...balances)),
              after_min_balance: "0",
              before_negative_days: balances.filter((balance) => balance < 0).length,
              after_negative_days: 0,
              recommendation: "",
            },
          }[part];
      return route.fulfill({ json, headers });
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    const { trouble } = state;
    state.sent.push({ method: request.method(), path, body });
    state.trouble = undefined;
    await state.wait;
    const fail = ({ status, detail }: { status: number; detail?: string }) =>
      route.fulfill({
        status,
        headers,
        ...(detail ? { json: { detail } } : { body: "<html></html>" }),
      });
    if (typeof trouble === "object" && !trouble.saved) return fail(trouble);
    if (trouble === "lost") return route.abort();
    let id = 1;
    if (request.method() === "DELETE")
      state.items = state.items.filter((saved) => !path.endsWith(`/${saved.item_id}`));
    else if (request.method() === "PUT" && path.includes("/1/"))
      state.items = state.items.map((saved) =>
        path.endsWith(`/${saved.item_id}`) ? { ...saved, ...body } : saved,
      );
    else if (!path) state.accounts += 1;
    else if (request.method() === "POST") {
      id = state.sent.length + 10;
      const kind = path.endsWith("incomes") ? "income" : "bill";
      state.items.push(item(kind, id, String(body.name), body));
    }
    if (trouble === "reply lost") return route.abort();
    if (trouble) return fail(trouble);
    return route.fulfill({ json: { id }, headers });
  });
  await page.clock.setFixedTime(new Date(2026, 11, 16, 12));
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.removeItem("cashflow-account-id");
    localStorage.setItem("cashflow-access-token", "made-up");
  });
  await page.reload();
  await expect(heading(page, 1)).toBeVisible();
  return state;
}

const headings = [
  "Step 1 of 4 What is in your account now?",
  "Step 2 of 4 When do you get paid next?",
  "Step 3 of 4 What bills are coming up?",
  "Step 4 of 4 What do you spend in a usual week?",
];
export const heading = (page: Page, step: number) =>
  page.getByRole("heading", { name: headings[step - 1], exact: true });

export const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();

/** A field or a list, by its visible name. */
export const field = (page: Page, name: string) =>
  page
    .getByLabel(name, { exact: true })
    .or(page.getByRole("combobox", { name, exact: true }))
    .first();

/** Fills the fields on the screen, by their visible names. */
export async function fill(page: Page, fields: Record<string, string>) {
  for (const [name, value] of Object.entries(fields)) {
    const box = field(page, name);
    if (await box.evaluate((element) => element instanceof HTMLSelectElement))
      await box.selectOption({ label: value });
    else await box.fill(value);
  }
}

export const PAY = {
  "Amount you take home": "900",
  "How often": "Every two weeks",
  "Next payday": "2026-12-23",
};
export const RENT = { Name: "Rent", Amount: "$1,500", "Next due date": "2026-12-28" };
