import { expect, test, type Locator, type Page } from "@playwright/test";
import { shareSample } from "./sample";

const ESTIMATE = "An estimate from your plan, not financial advice.";
const projection = (url: URL) => url.pathname.endsWith("/projection");
const account = (url: URL) => /\/accounts\/\d+$/.test(url.pathname);

const openSample = shareSample();

function card(page: Page) {
  return page.getByRole("region", { name: "Safe to spend today" });
}

async function readMoney(locator: Locator) {
  return Number((await locator.innerText()).replace(/[$,]/g, ""));
}

async function expectAmount(page: Page, amount: number) {
  await expect.poll(() => readMoney(card(page).locator("strong"))).toBe(amount);
}

const lowest = (page: Page) =>
  page.locator(".metric-card", { hasText: "Lowest projected" }).locator("strong");

/** Checks every word on the card, in order. */
async function expectCard(page: Page, lines: string[], button: string) {
  const tryIt = lines.includes(ESTIMATE) ? "What if I buy this?" : ""; // Only with an amount.
  await expect(card(page)).toHaveText(["Safe to spend today", ...lines, button, tryIt].join(""));
}

async function addItem(
  page: Page,
  kind: "Bill" | "Income",
  name: string,
  amount: string,
  date: string,
  balance?: string,
) {
  await page.getByRole("button", { name: /Add item/ }).click();
  const form = page.locator("form.item-form");
  if (balance) await form.getByLabel("Starting balance").fill(balance);
  await form.getByRole("button", { name: kind, exact: true }).click();
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Amount").fill(amount);
  await form.getByLabel("Recurrence").selectOption("ONCE");
  await form.getByLabel("First date").fill(date);
  await form.getByRole("button", { name: "Save and project" }).click();
  await expect(form).toBeHidden();
}

async function updateBalance(page: Page, balance: string, date: string) {
  await page.getByRole("button", { name: "Update balance" }).click();
  const dialog = page.getByRole("dialog", { name: "Update balance" });
  await dialog.getByLabel("Current balance").fill(balance);
  await dialog.getByLabel("Balance date").fill(date);
  await dialog.getByRole("button", { name: "Save balance" }).click();
  await expect(dialog).toBeHidden();
}

async function saveCushion(page: Page, cushion: string) {
  await card(page)
    .getByRole("button", { name: /cushion/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Your cushion" });
  await dialog.getByRole("textbox", { name: "Cushion" }).fill(cushion);
  await dialog.getByRole("button", { name: "Save cushion" }).click();
  await expect(dialog).toBeHidden();
}

test("safe to spend explains every state", async ({ page }) => {
  test.slow();
  await page.clock.setFixedTime(new Date(2026, 11, 16, 12));
  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(`safe-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password").fill("correct-horse-battery-staple");
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("heading", { name: "Projection", exact: true })).toBeVisible();
  // The sample numbers shown before there is a plan are not the person's own.
  await expect(card(page)).toHaveCount(0);

  await addItem(page, "Income", "Pay", "900", "2027-01-04", "1000");
  await expectCard(page, ["Add your bills to see this."], "Set a cushion");
  await updateBalance(page, "1000", "2026-09-17");
  await expectCard(page, ["Update your balance to see this."], "Set a cushion");
  await updateBalance(page, "1000", "2026-12-16");

  await addItem(page, "Bill", "Phone", "60", "2026-12-18");
  await addItem(page, "Bill", "Rent", "700", "2026-12-28");
  await expectCard(
    page,
    [
      "$240",
      "If you spent this today, your plan would still be at or above $0 through Mar 15. Its lowest day is Dec 28.",
      ESTIMATE,
    ],
    "Set a cushion",
  );

  await saveCushion(page, "100");
  const roomLeft = [
    "$140",
    "If you spent this today, your plan would still be at or above your $100 cushion through Mar 15. Its lowest day is Dec 28.",
    ESTIMATE,
  ];
  await expectCard(page, roomLeft, "Change cushion");
  await page.reload();
  await expectCard(page, roomLeft, "Change cushion");

  await saveCushion(page, "240");
  await expectCard(
    page,
    ["$0", "Your plan already comes down to your $240 cushion on Dec 28.", ESTIMATE],
    "Change cushion",
  );
  await saveCushion(page, "300");
  await expectCard(
    page,
    [
      "$0",
      "At its lowest, on Dec 28, your plan is $60 below your $300 cushion, before any extra spending.",
      ESTIMATE,
    ],
    "Change cushion",
  );

  // Changing the plan keeps the cushion. A bill due today counts.
  await saveCushion(page, "100");
  await addItem(page, "Bill", "Groceries", "90", "2026-12-16");
  await expect(card(page)).toContainText("$50If you spent this today");
  await expect(card(page)).toContainText("your $100 cushion");

  // An old balance adds a line, and one with no days left shows no amount.
  await updateBalance(page, "1000", "2026-12-10");
  await expectCard(
    page,
    [
      "$50",
      "If you spent this today, your plan would still be at or above your $100 cushion through Mar 9. Its lowest day is Dec 28.",
      "Based on your Dec 10 balance. If you have spent anything since then that is not in your plan, update your balance first.",
      ESTIMATE,
    ],
    "Change cushion",
  );
  await updateBalance(page, "1000", "2026-09-17");
  await expectCard(page, ["Update your balance to see this."], "Change cushion");
  await updateBalance(page, "1000", "2026-09-18");
  await expect(card(page)).toContainText("$810If you spent this today");
  await expect(card(page)).toContainText("through Dec 16. Its lowest day is Dec 16.");

  // Below $0 without a cushion.
  await saveCushion(page, "0");
  await updateBalance(page, "819.50", "2026-12-16");
  await expectCard(
    page,
    [
      "$0",
      "At its lowest, on Dec 28, your plan is $30.50 below $0, before any extra spending.",
      ESTIMATE,
    ],
    "Set a cushion",
  );
  await updateBalance(page, "850", "2026-12-16");
  await expectCard(
    page,
    ["$0", "Your plan already comes down to $0 on Dec 28.", ESTIMATE],
    "Set a cushion",
  );

  // Twice a month, with the days the server works out. Pay moves back from a weekend or holiday, and bills forward.
  for (const [kind, name, first, second, dates] of [
    ["Income", "Job", "5", "20", "18 Dec, 5 Jan, 20 Jan, 5 Feb, 19 Feb, 5 Mar"],
    ["Income", "Shop", "15", "31", "31 Dec, 15 Jan, 29 Jan, 12 Feb, 26 Feb, 15 Mar"],
    ["Bill", "Loan", "15", "31", "31 Dec, 15 Jan, 1 Feb, 16 Feb, 1 Mar, 15 Mar"],
  ] as const) {
    await page.getByRole("button", { name: /Add item/ }).click();
    const form = page.locator("form.item-form");
    await form.getByRole("button", { name: kind, exact: true }).click();
    await form.getByLabel("Name").fill(name);
    await form.getByLabel("Amount").fill("10");
    await form.getByLabel("Recurrence").selectOption("SEMI_MONTHLY");
    await form.getByLabel("First day").selectOption(first);
    await form.getByLabel("Second day").selectOption(second);
    await form.getByRole("button", { name: "Save and project" }).click();
    await expect(form).toBeHidden();
    const more = page.getByRole("button", { name: /View all days/ });
    if (await more.isVisible()) await more.click();
    const posted = page
      .locator(".day-row")
      .filter({ has: page.locator(".event", { hasText: name }) });
    await expect(posted).toHaveCount(6);
    const shown = await posted.locator(".date-block").allInnerTexts();
    expect(shown.map((date) => date.replace(/\s+/g, " ").replace(/^0/, "")).join(", ")).toBe(dates);
  }

  await page.getByRole("button", { name: "Assumptions", exact: true }).click();
  await expect(
    page.getByText(
      "Safe to spend looks from today to the end of the projection, and counts today's bills and income.",
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  page.once("dialog", (confirm) => void confirm.accept());
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

/** "Now" in the purchase result is the same as the amounts on the page. */
async function expectPurchaseMatchesPage(page: Page) {
  const low = await lowest(page).innerText();
  const safe = await card(page).locator("strong").innerText();
  await card(page).getByRole("button", { name: "What if I buy this?" }).click();
  const dialog = page.getByRole("dialog", { name: "What if I buy this?" });
  await dialog.getByLabel("Price").fill("1");
  await dialog.getByRole("button", { name: "Show the effect" }).click();
  await expect(dialog.getByRole("status")).toContainText(`Lowest balanceNow: ${low} on `);
  await expect(dialog.getByRole("status")).toContainText(`$50 cushionNow: ${safe}With`);
  await page.keyboard.press("Escape");
}

test("applying and undoing a recommendation updates the amounts, and trying a purchase changes nothing", async ({
  page,
}) => {
  await openSample(page);
  await saveCushion(page, "50");
  await expect(card(page)).toContainText(/\$0At its lowest, on .* below your \$50 cushion/);
  const before = await card(page).innerText();
  const lowBefore = await lowest(page).innerText();
  await expectPurchaseMatchesPage(page);
  await page.getByRole("button", { name: "Apply this change" }).first().click();
  await expect(card(page)).toContainText("at or above your $50 cushion");
  await expect(lowest(page)).not.toHaveText(lowBefore);
  await expectAmount(page, (await readMoney(lowest(page))) - 50);
  await expectPurchaseMatchesPage(page);
  await page.getByRole("button", { name: "Undo change" }).first().click();
  await expect(card(page)).toHaveText(before, { useInnerText: true });
  await expectPurchaseMatchesPage(page);
  await page.reload();
  await expect(card(page)).toHaveText(before, { useInnerText: true });
  await expect(lowest(page)).toHaveText(lowBefore);
});

test("the cushion form works from the keyboard and shows its own failures", async ({ page }) => {
  await openSample(page);
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await saveCushion(page, "0"); // The plan is shared with the tests above.
  await updateBalance(page, "10000", today);
  await expect(page.locator(".balance-card strong")).toHaveText("$10,000");
  const room = await readMoney(card(page).locator("strong"));
  const open = card(page).getByRole("button", { name: "Set a cushion" });
  const dialog = page.getByRole("dialog", { name: "Your cushion" });
  const input = dialog.getByRole("textbox", { name: "Cushion" });

  await open.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("0");
  await expect(dialog).toContainText(
    "The least you want left in your account on any day. It applies on the web and your phone.",
  );
  for (let press = 0; press < 8; press += 1) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body || !!document.activeElement?.closest("dialog"),
      ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  await open.click();
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  // It stays open while saving, so a late failure is still seen.
  await page.route("**/cushion", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fulfill({ status: 500, json: { detail: "Synthetic failure" } });
  });
  await open.click();
  await input.fill("25");
  await dialog.getByRole("button", { name: "Save cushion" }).click();
  await expect(dialog.getByRole("button", { name: "Saving…" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Close" })).toBeDisabled();
  for (let press = 0; press < 4; press += 1) await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await expect(dialog.getByRole("alert")).toHaveText("Synthetic failure");
  expect(await dialog.evaluate((element) => element.matches(":modal"))).toBe(true);
  await page.unroute("**/cushion");

  // The server's own message, and no second copy on the page behind the form.
  await input.fill("999999999999999");
  await dialog.getByRole("button", { name: "Save cushion" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Cushion: ");
  await expect(page.locator(".error-notice")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expectAmount(page, room);

  // Typing replaces the old value.
  await open.press("Enter");
  await page.keyboard.type("25.50");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  const change = card(page).getByRole("button", { name: "Change cushion" });
  await expect(change).toBeFocused();
  await expectAmount(page, room - 25.5);
  await expect(card(page)).toContainText("your $25.50 cushion");
  await change.click();
  await expect(input).toHaveValue("25.50");
  await page.keyboard.press("Escape");
});

test("a failed or slow load never mixes old and new data", async ({ page }) => {
  await openSample(page);
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await updateBalance(page, "10000", today);
  await saveCushion(page, "100");
  await expect(card(page)).toContainText("your $100 cushion");
  const room = await readMoney(card(page).locator("strong"));

  // The new projection arrives but the new cushion does not, so neither is used.
  await page.route(account, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 500, json: { detail: "Synthetic failure" } })
      : route.continue(),
  );
  await updateBalance(page, "11000", today);
  await expect(page.locator(".error-notice")).toContainText(
    "Your balance was saved, but the new projection could not be loaded.",
  );
  await expectAmount(page, room);
  await expect(page.locator(".balance-card strong")).toHaveText("$10,000");

  // Nothing is shown when the first load fails.
  await page.reload();
  await expect(page.locator(".error-notice")).toContainText("could not be loaded");
  await expect(card(page)).toHaveCount(0);
  await page.unroute(account);

  // Nothing is shown until the first load finishes.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(projection, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  await page.reload();
  await expect(page.getByText("Loading your plan…")).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  release();
  await expectAmount(page, room + 1000);
  await page.unroute(projection);

  // An old projection that arrives after a newer one is ignored.
  let slow = true;
  let arrived = false;
  let releaseOld = () => {};
  const oldHeld = new Promise<void>((resolve) => (releaseOld = resolve));
  await page.route(projection, async (route) => {
    if (!slow) return route.continue();
    slow = false;
    const response = await route.fetch();
    await oldHeld;
    await route.fulfill({ response });
    arrived = true;
  });
  await updateBalance(page, "12000", today);
  await expect.poll(() => slow).toBe(false);
  await updateBalance(page, "13000", today);
  await expectAmount(page, room + 3000);
  releaseOld();
  await expect.poll(() => arrived).toBe(true);
  await page.waitForTimeout(300);
  await expectAmount(page, room + 3000);
});
