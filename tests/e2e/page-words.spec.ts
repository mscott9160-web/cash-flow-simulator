import { expect, test, type Page } from "@playwright/test";
import { mockSetup } from "./mockSetup";
import { mockPlan } from "./mockPlan";
import { openTab, openUiPlan, TABS, UI_PLAN } from "./uiPlan";

/*
 * The words at the top of each page, and the notes that keep the app honest: it is not financial
 * advice, and balances are typed in, never read from a bank (polish step 4, 2027-01-01).
 */
const NOT_ADVICE = "An estimate from your plan, not financial advice.";

const PAGES = {
  Projection: { eyebrow: "Your next 90 days", addItem: true },
  Income: { eyebrow: "Your plan", subheading: "Pay and other money coming in.", addItem: false },
  Bills: {
    eyebrow: "Your plan",
    subheading: "Bills and other payments going out.",
    addItem: false,
  },
  "How it works": {
    eyebrow: "Good to know", // Not "The rules" over "The rules your plan follows" (Sage, PR #99).
    subheading: "How your plan counts dates, pay, and bills.",
    addItem: false,
  },
  Settings: { eyebrow: "Your account", subheading: "", addItem: false },
};

const heading = (page: Page) => page.locator(".heading-row");

test("each page names itself, with its own small label and line under the title", async ({
  page,
}) => {
  await openUiPlan(page);
  for (const tab of TABS) {
    const words = PAGES[tab];
    await openTab(page, tab);
    await expect(heading(page).locator(".eyebrow")).toHaveText(words.eyebrow);
    await expect(heading(page).getByRole("heading", { level: 1 })).toHaveText(tab);
    if ("subheading" in words) {
      if (words.subheading) await expect(page.locator(".subheading")).toHaveText(words.subheading);
      else await expect(page.locator(".subheading")).toHaveCount(0);
    }
    // Settings adds nothing to the plan, and the lists have their own add button.
    await expect(heading(page).getByRole("button", { name: /Add item/ })).toHaveCount(
      words.addItem ? 1 : 0,
    );
  }
  await openTab(page, "Bills");
  await expect(page.getByRole("heading", { name: "Your bills" })).toBeVisible();
  // A fixed bill due on a weekend is paid the next business day, so not "the day it is due".
  await expect(page.getByText("Your plan counts each one on the day it is paid.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Add bill/ })).toHaveCount(1);
  await openTab(page, "Income");
  await expect(page.getByRole("heading", { name: "Your income" })).toBeVisible();
  await openTab(page, "How it works");
  await expect(page.getByRole("heading", { name: "The rules your plan follows" })).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(
    /Assumptions|Spending|projection engine|Locked v1|Product boundaries|deterministic/,
  );
});

test("nothing says the balance came from a bank, and a message stays on its own page", async ({
  page,
}) => {
  await openUiPlan(page);
  const card = page.locator(".balance-card");
  await expect(card).toContainText("As of Dec 16");
  await expect(page.locator("footer")).toHaveText(/cashflow\s*90 days · US dollars/);
  expect(await page.locator("body").innerText()).not.toMatch(/[Ss]ync/);

  await openTab(page, "Bills");
  await page.getByRole("button", { name: "Pause Phone" }).click();
  await expect(page.locator("footer")).toContainText("Phone paused");
  await openTab(page, "Projection");
  await expect(page.locator("footer")).not.toContainText("Phone paused");
  await expect(card).not.toContainText("Phone paused");
});

test("the suggestion and the what-if result both say they are not financial advice", async ({
  page,
}) => {
  await openUiPlan(page);
  const note = page.locator(".recommendation .advice-note");
  await expect(note).toHaveText(NOT_ADVICE);
  // Small and quiet, like the note on Safe to spend, and never under 12px.
  const [size, color, muted] = await note.evaluate((element) => {
    const style = getComputedStyle(element);
    const probe = document.createElement("span");
    probe.style.color = "var(--muted)";
    document.body.append(probe);
    const mutedColor = getComputedStyle(probe).color;
    probe.remove();
    return [parseFloat(style.fontSize), style.color, mutedColor];
  });
  expect(size).toBeGreaterThanOrEqual(12);
  expect(color).toBe(muted);

  await page
    .getByRole("region", { name: "Safe to spend today" })
    .getByRole("button", { name: "What if I buy this?" })
    .click();
  const form = page.getByRole("dialog", { name: "What if I buy this?" });
  await form.getByLabel("Price").fill("20");
  await form.getByRole("button", { name: "Show the effect" }).click();
  await expect(form.locator(".purchase-result")).toContainText(NOT_ADVICE);
});

test("setup is called setup", async ({ page }) => {
  await mockSetup(page);
  await expect(heading(page).getByRole("heading", { level: 1 })).toHaveText("Set up your plan");
  await expect(heading(page).locator(".eyebrow")).toHaveText("Getting started");
  await expect(page.locator(".subheading")).toHaveCount(0);
});

test("only a bill that can move says so, and a paused one says it is paused", async ({ page }) => {
  await openUiPlan(page);
  await openTab(page, "Bills");
  const row = (name: string) => page.locator(".saved-item", { hasText: name });
  await expect(page.locator(".item-moves")).toHaveText(["Can move within the month"]);
  await expect(row("Card payment").locator(".item-moves")).toHaveCount(1);
  for (const name of ["Phone", "Rent"]) await expect(row(name)).not.toContainText(/move/i);
  // Name, how often and the date, then the amount: no "Active" on every row, and no arrow mark.
  await expect(row("Rent")).toContainText("RentMonthly · Dec 26$700");
  expect(await page.locator("body").innerText()).not.toMatch(/Active|Date cannot move|↗/);
});

test("Settings has one sign out, at the top, and no plan buttons", async ({ page }) => {
  await openUiPlan(page);
  await expect(page.getByRole("button", { name: "Apply this change" }).first()).toBeVisible();
  await openTab(page, "Settings");
  await expect(page.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(1);
  await expect(page.locator(".topbar").getByRole("button", { name: "Sign out" })).toHaveText(
    "Sign out",
  );
  await expect(page.getByRole("button", { name: "Sign out everywhere" })).toHaveCount(1);
  await expect(heading(page).getByRole("button")).toHaveCount(0);
  // The policy links come last, after the account actions.
  const order = await page
    .locator(".settings-panel h2, .settings-panel .policy-links")
    .evaluateAll((parts) => parts.map((part) => part.textContent?.slice(0, 20)));
  expect(order.at(-1)).toMatch(/^Privacy/);
});

test("a date moved off a weekend or holiday says why, where it is shown", async ({ page }) => {
  await openUiPlan(page);
  const rule =
    "Dates on a weekend or holiday move: a bill that cannot move is paid on the next business day, and money coming in arrives on the business day before.";
  // Not under the first week, which has no moved date.
  await expect(page.locator(".moved-rule")).toHaveCount(0);
  await page.getByRole("button", { name: /View all days/ }).click();
  await expect(page.locator(".moved-rule")).toHaveText(rule);
  const rent = page.locator(".day-row", { hasText: "Rent" });
  await expect(rent.locator(".moved-tag")).toHaveText("Moved from Dec 26");
  await expect(rent).toHaveAccessibleName(/Rent -\$700, Moved from Dec 26\. \$240$/);
  // Phone is paid on its own date, and Card payment can move, so neither is tagged.
  await expect(page.locator(".moved-tag")).toHaveCount(1);

  await rent.click();
  await expect(page.getByRole("dialog").locator(".moved-note")).toHaveText(
    "Rent is due Dec 26, a weekend or holiday, so it is paid on the next business day.",
  );
});

test("an old move for a bill that cannot move does not hide the weekend rule", async ({ page }) => {
  // Rent was moved by a suggestion before it was changed to "cannot move". The server leaves that move out,
  // so Rent is on the rule's day, and it is explained that way.
  await mockPlan(page, UI_PLAN.days, {
    ...UI_PLAN,
    overrides: [
      {
        id: 1,
        item_id: 2,
        bill_name: "Rent",
        occurrence_date: "2026-12-26",
        new_date: "2026-12-28",
        created_at: "2026-12-16T12:00:00Z",
        paid_early: false,
      },
    ],
  });
  await page.getByRole("button", { name: /View all days/ }).click();
  const rent = page.locator(".day-row", { hasText: "Rent" });
  await expect(rent.locator(".moved-tag")).toHaveText("Moved from Dec 26");
  await expect(page.locator(".moved-tag")).toHaveCount(1);
  await rent.click();
  await expect(page.getByRole("dialog").locator(".moved-note")).toHaveText(
    "Rent is due Dec 26, a weekend or holiday, so it is paid on the next business day.",
  );
});

test("How it works names the rules once", async ({ page }) => {
  await openUiPlan(page);
  await openTab(page, "How it works");
  const words = await page.locator(".content").innerText();
  expect(words.match(/the rules/gi)).toHaveLength(1);
  await expect(page.getByRole("heading", { name: "When money comes in" })).toBeVisible();
});
