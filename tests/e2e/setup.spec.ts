import { expect, test, type Page } from "@playwright/test";
import { item, mockPlan } from "./mockPlan";
import { field, fill, heading, mockSetup, PAY, press, RENT } from "./mockSetup";
import { plan, rent, TODAY } from "./plans";

const LOST = "Could not save. Check your connection and try again.";
const CANNOT_CHECK = "Could not check for a saved plan. Check your connection and try again.";
const card = (page: Page) => page.getByRole("region", { name: "Finish setting up" });
const names = (state: { items: { name: string }[] }) => state.items.map(({ name }) => name);
const never = { day_of_month: null, second_day_of_month: null };

/** Saves the balance and opens the given step, skipping the ones before it. */
async function openStep(page: Page, step: number) {
  await fill(page, { Balance: "620" });
  await press(page, "Save and continue");
  for (let skipped = 2; skipped < step; skipped += 1) await press(page, "Skip for now");
  await expect(heading(page, step)).toBeFocused();
}

test("the first screen says what the app does, and fits every width", async ({ page }) => {
  await page.goto("/");
  const intro = page.locator(".auth-story");
  await expect(intro).toHaveText(
    "See when your balance could run low, up to 90 days ahead.Add your balance, pay, and bills. No bank login needed.",
  );
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(intro.getByRole("heading")).toBeInViewport({ ratio: 1 });
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways, `${width}px`).toBe(0);
  }
});

test("a new account shows setup on every tab, and no number the person did not enter", async ({
  page,
}) => {
  const state = await mockSetup(page);
  await expect(heading(page, 1)).toBeFocused();
  await expect(page.getByLabel("Balance")).toHaveValue("");
  await fill(page, { Balance: "12" });
  for (const tab of ["Projection", "Income", "Bills"]) {
    await press(page, tab);
    await expect(heading(page, 1)).toBeVisible();
    await expect(page.locator("nav [aria-current=page]")).toHaveText([tab]);
    await expect(page.getByLabel("Balance")).toHaveValue("12");
    await expect(page.getByRole("button", { name: /Add/ })).toHaveCount(0);
    expect(await page.locator("body").innerText()).not.toMatch(/\$|[Ss]ample|negative day/);
    expect((await page.locator(".content").innerText()).match(/\d+/g)).toEqual(["1", "4"]);
  }
  await press(page, "How it works");
  await expect(page.getByRole("heading", { name: "Business days" })).toBeVisible();
  await expect(heading(page, 1)).toBeHidden();
  await press(page, "Settings");
  await expect(page.getByRole("button", { name: "Delete account" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Export a/ })).toHaveCount(0);
  await expect(heading(page, 1)).toBeHidden();
  await press(page, "Projection");
  await expect(page.getByLabel("Balance")).toHaveValue("12");
  expect(state.loads).toBe(0);
  await press(page, "Sign out");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("four steps save the plan and show the answer", async ({ page }) => {
  const state = await mockSetup(page);
  state.days = plan(TODAY, 620, [
    [TODAY, -100],
    ["2026-12-28", -1500],
    ["2027-03-01", 500],
  ]);
  await expect(page.getByText(/Use the number your bank app shows\./)).toBeVisible();
  await fill(page, { Balance: "$620" });
  await page.keyboard.press("Enter");
  await expect(heading(page, 2)).toBeFocused();
  expect(state.sent).toEqual([
    {
      method: "POST",
      path: "",
      body: { starting_balance: "620", as_of: TODAY, day_complete: false },
    },
  ]);

  await expect(page.getByLabel("Name")).toHaveValue("Paycheck");
  await expect(page.getByRole("button", { name: "Skip for now" })).toBeVisible();
  await expect(field(page, "How often")).toHaveValue("BIWEEKLY");
  await fill(page, PAY);
  await press(page, "Continue");
  await expect(heading(page, 3)).toBeFocused();
  await expect(field(page, "How often")).toHaveValue("MONTHLY");

  await fill(page, RENT);
  await press(page, "Save and add another");
  await expect(page.getByText("Added: Rent, $1,500")).toBeVisible();
  await expect(page.getByText("You can change these later.")).toBeVisible();
  await expect(page.locator(".setup-form .sr-only[role=status]")).toHaveText("Rent added.");
  await expect(page.getByLabel("Name")).toBeFocused();
  for (const label of ["Name", "Amount", "Next due date"])
    await expect(page.getByLabel(label, { exact: true })).toHaveValue("");
  await fill(page, {
    Name: "Phone",
    Amount: "60",
    "How often": "Twice a month",
    "First day": "Last day of the month",
    "Second day": "2nd",
    "Next due date": "2026-12-31",
  });
  await press(page, "Save and add another");
  await expect(page.getByText("Added: Phone, $60")).toBeVisible();
  // Nothing more was typed, so nothing more is saved.
  await press(page, "Continue");
  await expect(heading(page, 4)).toBeFocused();
  await fill(page, { "Everyday spending each week": "100" });
  expect(state.loads).toBe(0);
  await press(page, "Save and see my plan");

  await expect(page.getByRole("heading", { name: "Projection", exact: true })).toBeFocused();
  await expect(page.locator(".subheading")).toHaveText(
    "Your balance could go below $0 on Dec 28. Its lowest point is -$980, on Dec 28.",
  );
  await expect(card(page)).toHaveCount(0);
  expect(state.loads).toBe(1);
  expect(state.sent.slice(1)).toEqual([
    {
      method: "POST",
      path: "/1/incomes",
      body: {
        name: "Paycheck",
        amount: "900",
        recurrence: { kind: "BIWEEKLY", anchor: "2026-12-23", ...never },
      },
    },
    {
      method: "POST",
      path: "/1/bills",
      body: {
        name: "Rent",
        amount: "1500",
        recurrence: { kind: "MONTHLY", anchor: "2026-12-28", ...never },
        flexibility: "FIXED",
      },
    },
    {
      method: "POST",
      path: "/1/bills",
      body: {
        name: "Phone",
        amount: "60",
        recurrence: {
          kind: "SEMI_MONTHLY",
          anchor: "2026-12-31",
          day_of_month: 2,
          second_day_of_month: 31,
        },
        flexibility: "FIXED",
      },
    },
    {
      method: "POST",
      path: "/1/bills",
      body: {
        name: "Everyday spending",
        amount: "100",
        recurrence: { kind: "WEEKLY", anchor: TODAY, ...never },
        flexibility: "FIXED",
      },
    },
  ]);
  await press(page, "Bills");
  await expect(page.getByRole("button", { name: "Edit Everyday spending" })).toBeVisible();
});

test("skipped steps are offered again, and only those", async ({ page }) => {
  const state = await mockSetup(page);
  await openStep(page, 4);
  await press(page, "Skip for now");
  await expect(page.locator(".subheading")).toHaveText(
    "Add your bills to see if your balance could go below $0.",
  );
  await expect(card(page).getByRole("listitem")).toHaveText(["Pay", "Bills", "Everyday spending"]);

  // Stopping after any saved step keeps it, also when the page is closed in the middle.
  await press(page, "Continue");
  await expect(heading(page, 2)).toBeFocused();
  await fill(page, PAY);
  await press(page, "Continue");
  await expect(heading(page, 3)).toBeFocused();
  await page.reload();
  await expect(card(page).getByRole("listitem")).toHaveText(["Bills", "Everyday spending"]);
  expect(names(state)).toEqual(["Paycheck"]);

  // Bills are done, so the next one is step 4.
  await press(page, "Continue");
  await expect(heading(page, 3)).toBeFocused();
  await fill(page, RENT);
  await press(page, "Continue");
  await expect(heading(page, 4)).toBeFocused();
  state.loadFails = true;
  await press(page, "Skip for now");
  await expect(page.getByRole("alert")).toHaveText("The saved projection could not be loaded.");
  await expect(page.getByRole("heading", { name: "Projection", exact: true })).toBeVisible();
  expect(await page.locator(".content").innerText()).not.toContain("$");
  state.loadFails = false;
  await press(page, "Retry loading account data");
  await expect(card(page).getByRole("listitem")).toHaveText(["Everyday spending"]);

  // "Hide this" is for this plan, on this device.
  await press(page, "Hide this");
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Projection", exact: true })).toBeFocused();
  await page.reload();
  await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await page.evaluate(() => {
    localStorage.removeItem("cashflow-setup-hidden-1");
    localStorage.setItem("cashflow-setup-hidden-2", "1");
  });
  await page.reload();
  await expect(card(page)).toBeVisible();
  // The sample plan never asks for anything.
  await page.evaluate(() => localStorage.setItem("cashflow-demo", "1"));
  await page.reload();
  await expect(page.getByText("Sample data:")).toBeVisible();
  await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test("the answer says when no income was added, and when the plan has ended", async ({ page }) => {
  const { answers } = await mockPlan(page, plan(TODAY, 1000, [rent]), {
    bills: [item("bill", 1, "Rent")],
  });
  await expect(page.locator(".subheading")).toHaveText(
    "Your balance stays at or above $0 through Mar 15. Its lowest point is $300, on Dec 28. You have not added any income yet.",
  );
  await expect(card(page).getByRole("listitem")).toHaveText(["Pay", "Everyday spending"]);
  answers.days = plan("2026-08-01", 1000, []);
  await page.reload();
  await expect(page.locator(".subheading")).toHaveText("Update your balance to see what is ahead.");
});

test("anything typed is saved or explained", async ({ page }) => {
  const state = await mockSetup(page);
  /** Presses the button, and expects the message to be linked to the field that has the keyboard. */
  async function refused(button: string, label: string, text: string) {
    const before = state.sent.length;
    await press(page, button);
    const box = field(page, label);
    await expect(box).toBeFocused();
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await expect(box).toHaveAccessibleDescription(new RegExp(`${text.replace(/[.$]/g, "\\$&")}$`));
    await expect(page.getByRole("alert")).toHaveText([text]);
    expect(state.sent).toHaveLength(before);
  }
  for (const typed of ["", "1200,50", "ten"]) {
    await fill(page, { Balance: typed });
    await refused("Save and continue", "Balance", "Enter a balance, such as 1200.50.");
  }
  await fill(page, { Balance: "-25.50" });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await press(page, "Save and continue");
  await expect(heading(page, 2)).toBeFocused();
  expect(state.sent[0].body.starting_balance).toBe("-25.50");

  await refused("Save and add another", "Amount you take home", "Enter an amount above $0.");
  await fill(page, { "Next payday": "2026-12-23" });
  await refused("Continue", "Amount you take home", "Enter an amount above $0.");
  await fill(page, { "Amount you take home": "0", "Next payday": "" });
  await refused("Continue", "Amount you take home", "Enter an amount above $0.");
  await fill(page, { "Amount you take home": "900", Name: " " });
  await refused("Continue", "Name", "Enter a name.");
  await fill(page, { Name: "Job", "How often": "Twice a month" });
  await refused("Continue", "First day", "Choose both days.");
  await fill(page, { "First day": "5th", "Second day": "20th" });
  await refused("Continue", "Next payday", "Choose a date.");
  await fill(page, { "Next payday": "2026-12-15" });
  await refused("Continue", "Next payday", "Pick today or a later day.");
  await fill(page, { "Next payday": "" });
  // Cleared again, there is nothing to save.
  const noDays = { "First day": "Choose a day", "Second day": "Choose a day" };
  await fill(page, { Name: "Paycheck", "Amount you take home": "", ...noDays });
  await press(page, "Skip for now");
  await expect(heading(page, 3)).toBeFocused();
  await fill(page, { Name: "Rent" });
  await refused("Continue", "Amount", "Enter an amount above $0.");
  await fill(page, { Name: "" });
  await press(page, "Skip for now");
  await refused("Save and see my plan", "Everyday spending each week", "Enter an amount above $0.");
  expect(names(state)).toEqual([]);
});

test("a save that fails keeps the step and says why, once", async ({ page }) => {
  const state = await mockSetup(page);
  let finish = () => {};
  state.wait = new Promise((resolve) => (finish = resolve));
  state.trouble = "lost";
  await fill(page, { Balance: "620" });
  await press(page, "Save and continue");
  const saving = page.getByRole("button", { name: "Saving…" });
  await expect(saving).toBeDisabled();
  finish();
  await expect(page.getByRole("alert")).toHaveText([LOST]);
  await expect(page.getByLabel("Balance")).toHaveValue("620");
  await expect(page.getByRole("button", { name: "Save and continue" })).toBeFocused();
  await press(page, "Save and continue");
  await expect(heading(page, 2)).toBeFocused();
  await expect(page.getByRole("alert")).toHaveCount(0);

  for (const [trouble, text] of [
    [{ status: 409, detail: "You can have up to 200 items" }, "You can have up to 200 items"],
    [{ status: 502 }, LOST],
  ] as const) {
    state.trouble = trouble;
    state.wait = new Promise((resolve) => (finish = resolve));
    await fill(page, PAY);
    await press(page, "Save and add another");
    await expect(page.locator(".setup-form button")).toHaveText(["Continue", "Saving…"]);
    for (const button of await page.locator(".setup-form button").all())
      await expect(button).toBeDisabled();
    finish();
    await expect(page.getByRole("alert")).toHaveText([text]);
    await expect(page.getByLabel("Amount you take home")).toHaveValue("900");
    await expect(page.getByRole("button", { name: "Save and add another" })).toBeFocused();
  }
});

test("a lost reply does not add an item twice", async ({ page }) => {
  const state = await mockSetup(page);
  await openStep(page, 2);
  state.trouble = "reply lost";
  await fill(page, PAY);
  await press(page, "Save and add another");
  await expect(page.getByRole("alert")).toHaveText([LOST]);
  await press(page, "Save and add another");
  await expect(page.getByText("Added: Paycheck, $900")).toBeVisible();
  expect(names(state)).toEqual(["Paycheck"]);

  // The same pay again, on purpose, is a second item.
  await fill(page, { Name: "Paycheck", ...PAY });
  await press(page, "Continue");
  await expect(heading(page, 3)).toBeFocused();
  expect(names(state)).toEqual(["Paycheck", "Paycheck"]);

  // Changed after the message, the saved one is corrected.
  state.trouble = "reply lost";
  await fill(page, RENT);
  await press(page, "Continue");
  await expect(page.getByRole("alert")).toHaveText([LOST]);
  await fill(page, { Amount: "1400" });
  await press(page, "Continue");
  await expect(heading(page, 4)).toBeFocused();
  expect(state.items.slice(2).map((saved) => saved.amount)).toEqual(["1400"]);
  expect(state.sent.at(-1)!.method).toBe("PUT");

  // A save that never arrived is sent again, but not while nobody can tell whether it arrived.
  state.trouble = "lost";
  await fill(page, { "Everyday spending each week": "100" });
  await press(page, "Save and see my plan");
  await expect(page.getByRole("alert")).toHaveText([LOST]);
  const before = state.sent.length;
  state.listsFail = true;
  await press(page, "Save and see my plan");
  await expect(page.getByRole("button", { name: "Saving…" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveText([LOST]);
  expect(state.sent).toHaveLength(before);
  state.listsFail = false;
  await press(page, "Save and see my plan");
  await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
  expect(names(state)).toEqual(["Paycheck", "Paycheck", "Rent", "Everyday spending"]);

  // The form for one more item works the same way.
  await page.getByRole("button", { name: /Add item/ }).click();
  const form = page.getByRole("dialog");
  const save = form.getByRole("button", { name: "Save and project" });
  for (const [chosen, other] of [
    ["Income", "Bill"],
    ["Bill", "Income"],
  ]) {
    await form.getByRole("button", { name: chosen, exact: true }).click();
    await expect(form.getByRole("button", { name: chosen, pressed: true })).toBeVisible();
    await expect(form.getByRole("button", { name: other, pressed: false })).toBeVisible();
  }
  await form.getByLabel("Name").fill("Water");
  await form.getByLabel("Amount").fill("40");
  state.trouble = "reply lost";
  await save.click();
  await expect(form.getByRole("alert")).toHaveText(LOST);
  await save.click();
  await expect(form).toHaveCount(0);
  expect(names(state).filter((name) => name === "Water")).toEqual(["Water"]);

  // Closed instead, the plan is loaded again and shows what was saved after all.
  await press(page, "Bills");
  await page.getByRole("button", { name: /^Add bill/ }).click();
  await form.getByLabel("Name").fill("Gym");
  await form.getByLabel("Amount").fill("20");
  state.trouble = "reply lost";
  await save.click();
  await expect(form.getByRole("alert")).toHaveText(LOST);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Edit Gym" })).toBeVisible();
});

test("an item saved after all is kept when the person goes on to another one", async ({ page }) => {
  const state = await mockSetup(page);
  await openStep(page, 3);
  state.trouble = "reply lost";
  await fill(page, RENT);
  await press(page, "Save and add another");
  await expect(page.getByRole("alert")).toHaveText([LOST]);
  await fill(page, { Name: "Phone", Amount: "60" });
  await press(page, "Save and add another");
  await expect(page.locator(".setup-added li")).toHaveText([
    "Added: Rent, $1,500",
    "Added: Phone, $60",
  ]);
  expect(names(state)).toEqual(["Rent", "Phone"]);

  // A correction whose reply is lost too, then corrected once more, is still one item.
  state.trouble = "reply lost";
  await fill(page, { ...RENT, Name: "Gym", Amount: "20" });
  await press(page, "Continue");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeFocused();
  for (const amount of ["21", "22"]) {
    state.trouble = amount === "21" ? "reply lost" : undefined;
    await fill(page, { Amount: amount });
    await press(page, "Continue");
    if (amount === "21")
      await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeFocused();
  }
  await expect(heading(page, 4)).toBeFocused();
  expect(state.items.slice(2).map(({ name, amount }) => [name, amount])).toEqual([["Gym", "22"]]);
});

test("a plan the server already has is opened, never replaced", async ({ page }) => {
  const state = await mockSetup(page);
  const retry = page.getByRole("button", { name: "Retry loading account data" });
  const error = page.locator(".error-notice").getByRole("alert");
  // Nothing is sent while nobody can tell whether there is a plan.
  await fill(page, { Balance: "620" });
  state.planCheckFails = true;
  await press(page, "Save and continue");
  await expect(page.locator(".setup-form").getByRole("alert")).toHaveText([CANNOT_CHECK]);
  await expect(page.getByLabel("Balance")).toHaveValue("620");
  expect(state.sent).toEqual([]);
  state.planCheckFails = false;

  // The plan was made, but its reply was lost.
  state.trouble = "reply lost";
  await press(page, "Save and continue");
  await expect(page.getByRole("button", { name: "Save and continue" })).toBeEnabled();
  expect(state.accounts).toBe(1);
  await press(page, "Save and continue");
  await expect(card(page).getByRole("listitem")).toHaveText(["Pay", "Bills", "Everyday spending"]);
  await expect(page.getByRole("heading", { name: "Projection", exact: true })).toBeFocused();
  expect(state.sent).toHaveLength(1);

  // A browser that missed the plan finds it. Until then it shows an error, not step 1.
  await page.evaluate(() => localStorage.removeItem("cashflow-account-id"));
  state.planCheckFails = true;
  await page.reload();
  await expect(error).toHaveText(CANNOT_CHECK);
  for (const tab of ["Income", "Bills", "Projection"]) {
    await press(page, tab);
    await expect(error).toBeVisible();
    await expect(page.getByLabel("Balance")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Add/ })).toHaveCount(0);
  }
  state.planCheckFails = false;
  await retry.click();
  await expect(card(page)).toBeVisible();
  await expect(error).toHaveCount(0);
  expect(state.sent).toHaveLength(1);

  // Someone without a plan goes on to step 1 from the same error.
  state.accounts = 0;
  state.planCheckFails = true;
  await page.evaluate(() => localStorage.removeItem("cashflow-account-id"));
  await page.reload();
  await expect(error).toBeVisible();
  state.planCheckFails = false;
  await retry.click();
  await expect(heading(page, 1)).toBeFocused();
});

test("a double-click skips one step", async ({ page }) => {
  await mockSetup(page);
  await openStep(page, 2);
  await page.getByRole("button", { name: "Skip for now" }).dblclick();
  await expect(heading(page, 3)).toBeFocused();
  await page.waitForTimeout(100);
  await expect(heading(page, 3)).toBeVisible();
  await page.getByRole("button", { name: "Skip for now" }).dblclick();
  await expect(heading(page, 4)).toBeVisible();
});

test("after Continue on the card, Income and Bills show what is saved", async ({ page }) => {
  const state = await mockSetup(page);
  await openStep(page, 3);
  await fill(page, RENT);
  await press(page, "Continue");
  await expect(heading(page, 4)).toBeFocused();
  await press(page, "Skip for now");
  await press(page, "Continue");
  await expect(heading(page, 2)).toBeFocused();
  await press(page, "Bills");
  await expect(page.getByRole("button", { name: "Edit Rent" })).toBeVisible();
  await expect(heading(page, 2)).toBeHidden();
  await press(page, "Projection");
  await fill(page, PAY);
  await press(page, "Save and add another");
  await expect(page.getByText("Added: Paycheck, $900")).toBeVisible();
  await fill(page, { Name: "Side job" });

  // What was just added is there too, and what was typed is still in the step.
  await press(page, "Income");
  await expect(page.getByRole("button", { name: "Edit Paycheck" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Add income/ })).toBeVisible();
  await press(page, "Projection");
  await expect(page.getByLabel("Name")).toHaveValue("Side job");
  expect(names(state)).toEqual(["Rent", "Paycheck"]);
});

test("two items that look the same are both kept", async ({ page }) => {
  const state = await mockSetup(page);
  await openStep(page, 2);
  // Step 2 must remember the first one, or the second would look like its lost reply.
  await fill(page, PAY);
  await press(page, "Save and add another");
  await expect(page.locator(".setup-added li")).toHaveCount(1);
  state.trouble = "lost";
  await fill(page, { Name: "Paycheck", ...PAY });
  await press(page, "Save and add another");
  await expect(page.getByRole("alert")).toHaveText([LOST]);
  await press(page, "Save and add another");
  await expect(page.locator(".setup-added li")).toHaveCount(2);
  expect(names(state)).toEqual(["Paycheck", "Paycheck"]);
  await press(page, "Continue");
  await press(page, "Skip for now");
  await press(page, "Skip for now");
  await expect(card(page)).toBeVisible();

  // The same from the form, where the plan cannot be loaded after the first one.
  await press(page, "Bills");
  const form = page.getByRole("dialog");
  const save = form.getByRole("button", { name: "Save and project" });
  async function typeGym() {
    await page.getByRole("button", { name: /^Add bill/ }).click();
    await form.getByLabel("Name").fill("Gym");
    await form.getByLabel("Amount").fill("20");
  }
  state.loadFails = true;
  await typeGym();
  await save.click();
  await expect(page.getByText(/Your item was saved, but/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Gym" })).toHaveCount(1);
  state.trouble = "lost";
  await typeGym();
  await save.click();
  await expect(form.getByRole("alert")).toHaveText(LOST);
  await save.click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Gym" })).toHaveCount(2);
  expect(names(state).filter((name) => name === "Gym")).toHaveLength(2);
});

test("a server error after the item was saved does not add it twice", async ({ page }) => {
  const state = await mockSetup(page);
  await openStep(page, 3);
  for (const status of [500, 502, 504]) {
    state.trouble = { status, saved: true };
    await fill(page, { ...RENT, Name: `Bill ${status}` });
    await press(page, "Save and add another");
    await expect(page.getByRole("alert")).toHaveText([LOST]);
    await press(page, "Save and add another");
    await expect(page.getByText(`Added: Bill ${status}, $1,500`)).toBeVisible();
  }
  expect(names(state)).toEqual(["Bill 500", "Bill 502", "Bill 504"]);
});

test("Update balance asks whether the day is finished", async ({ page }) => {
  const { sent } = await mockPlan(page, plan(TODAY, 820, [rent]), {
    bills: [item("bill", 1, "Rent")],
  });
  await page.clock.setFixedTime(new Date(2026, 11, 28, 12));
  await page.reload();
  const dialog = page.getByRole("dialog", { name: "Update balance" });
  const question = (day: string) =>
    dialog.getByRole("group", {
      name: `Have all bills and pay for ${day} already gone through?`,
      exact: true,
    });
  const before = "Enter your balance from before any of them. We will count them for you.";
  for (const [balance, answer, complete] of [
    ["120", "Yes, or nothing was due", true],
    ["820", "No, or only some", false],
  ] as const) {
    await page.getByRole("button", { name: "Update balance" }).click();
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await dialog.getByLabel("Current balance").fill(balance);
    await dialog.getByRole("button", { name: "Save balance" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Choose yes or no.");
    const first = question("Dec 28").getByRole("radio").first();
    await expect(first).toBeFocused();
    await expect(first).toHaveAccessibleDescription("Choose yes or no.");
    expect(sent).toEqual([]);

    // The question follows the date, and an answer about another day does not count.
    await question("Dec 28").getByLabel("Yes, or nothing was due").check();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await dialog.getByLabel("Balance date").fill("2026-12-20");
    await expect(question("Dec 20").getByRole("radio", { checked: true })).toHaveCount(0);
    await dialog.getByLabel("Balance date").fill("2026-12-28");
    await question("Dec 28").getByLabel(answer).check();
    await expect(dialog.getByText(before)).toHaveCount(complete ? 0 : 1);
    await dialog.getByRole("button", { name: "Save balance" }).click();
    await expect(dialog).toHaveCount(0);
    expect(sent.pop()).toEqual({
      method: "PUT",
      path: "",
      body: { starting_balance: balance, as_of: "2026-12-28", day_complete: complete },
    });
  }
});

test("no step scrolls sideways, also with a long name", async ({ page }) => {
  await mockSetup(page);
  async function expectToFit(about: string) {
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      // The form would scroll by itself, without moving the page.
      const sideways = await page.evaluate(() =>
        Math.max(
          ...[document.documentElement, ...document.querySelectorAll(".setup-form")].map(
            (part) => part.scrollWidth - part.clientWidth,
          ),
        ),
      );
      expect.soft(sideways, `${about} at ${width}px`).toBe(0);
    }
  }
  await expectToFit("step 1");
  await openStep(page, 2);
  await fill(page, { "How often": "Twice a month" });
  await press(page, "Save and add another");
  await expectToFit("step 2");
  await fill(page, { "How often": "Monthly" });
  await press(page, "Skip for now");
  await fill(page, { ...RENT, Name: "W".repeat(60) });
  await press(page, "Save and add another");
  await expect(page.getByText(/^Added:/)).toBeVisible();
  await expectToFit("step 3");
  await press(page, "Continue");
  await expectToFit("step 4");
  await press(page, "Skip for now");
  await expect(card(page)).toBeVisible();
  await expectToFit("the card");
});
