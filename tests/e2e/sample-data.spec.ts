import { expect, test, type Page } from "@playwright/test";

const password = "correct-horse-battery-staple";

/** Checks that the sample plan made by `press` starts on the visitor's own date, not the UTC date. */
async function expectLocalDate(page: Page, press: () => Promise<void>) {
  // Read before pressing: the page may reload right after, which would end the evaluate.
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  const request = page.waitForRequest("**/api/v1/auth/demo");
  await press();
  expect((await request).postDataJSON()).toEqual({ as_of: today });
}

test.describe("far ahead of UTC", () => {
  // Its date is a day after the UTC date for most of the day.
  // Here rather than in a test of its own, because the server limits how many samples one network can make.
  test.use({ timezoneId: "Pacific/Kiritimati" });

  test("a visitor can explore, fix, and reset the sample plan without an account", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Privacy" })).toHaveAttribute(
      "href",
      /docs\/PRIVACY\.md$/,
    );
    await expectLocalDate(page, () =>
      page.getByRole("button", { name: "Try with sample data" }).click(),
    );

    const apply = page.getByRole("button", { name: "Apply this change" }).first();
    const undo = page.getByRole("button", { name: "Undo change" }).first();
    const applied = page.getByText(/Change applied to your plan for Car insurance/);
    const lowest = page.locator(".metric-card", { hasText: "Lowest projected" });

    await expect(
      page.getByText("Sample data: this income and these bills are made up."),
    ).toBeVisible();
    await expect(lowest).toContainText("3 negative days");
    await apply.click();
    await expect(applied).toBeVisible();
    await expect(lowest).toContainText("No negative days");

    // The copy survives a reload, and undo restores the problem.
    await page.reload();
    await expect(applied).toBeVisible();
    await undo.click();
    await expect(lowest).toContainText(/\d negative days/);

    // Starting over replaces a changed plan with a fresh one.
    await apply.click();
    await expect(applied).toBeVisible();
    await expectLocalDate(page, () => page.getByRole("button", { name: "Start over" }).click());
    await expect(lowest).toContainText(/\d negative days/);
    await expect(applied).toBeHidden();

    // Leaving the sample must not mark the next visitor's workspace as sample data.
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("cashflow-demo"))).toBeNull();
  });
});

async function register(page: Page, email: string) {
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("heading", { name: "Set up your plan", exact: true })).toBeVisible();
}

async function deleteAccount(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
}

test("a rejected form explains what is wrong", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByLabel("Email address").fill(`e2e-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password").fill("x".repeat(73));
  await page.getByRole("button", { name: /Create my workspace/ }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Password: String should have at most 72 characters",
  );
});

test("the sample and a real account never mix across tabs", async ({ page, context }) => {
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  const banner = (tab: Page) => tab.getByText("Sample data:");
  const other = await context.newPage();
  await page.goto("/");
  await other.goto("/");

  // Registering while the sample is open elsewhere: both tabs end up on the real account.
  await other.getByRole("button", { name: "Try with sample data" }).click();
  await expect(banner(other)).toBeVisible();
  // Kept for later, because the server limits how many samples one network can make.
  const sample = await other.evaluate(() => Object.entries(localStorage));
  await register(page, email);
  await expect(banner(page)).toHaveCount(0);
  await expect(banner(other)).toHaveCount(0);

  const realToken = await page.evaluate(() => localStorage.getItem("cashflow-access-token")!);

  // Signing out in one tab signs out the other.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(other.getByRole("button", { name: "Try with sample data" })).toBeVisible();

  // A tab that has not noticed a change yet still acts only on its own session.
  // Registering left the sample's account in place, so the other tab can open it again.
  await other.evaluate((saved) => {
    for (const [key, value] of saved) localStorage.setItem(key, value);
  }, sample);
  await other.reload();
  await expect(banner(other)).toBeVisible();
  const sampleToken = new Map(sample).get("cashflow-access-token");
  await other.evaluate((token) => {
    localStorage.clear();
    localStorage.setItem("cashflow-access-token", token);
  }, realToken);
  const request = other.waitForRequest(
    (candidate) => candidate.method() === "DELETE" && candidate.url().endsWith("/users/me"),
  );
  await other.getByRole("button", { name: "Settings", exact: true }).click();
  other.once("dialog", (dialog) => void dialog.accept());
  await other.getByRole("button", { name: "Delete account" }).click();
  // Compared without printing, so a failure never shows a token in a public log.
  const sent = await (await request).headerValue("authorization");
  expect(sent === `Bearer ${sampleToken}`, "Delete used the sample's own token").toBe(true);
  await expect(banner(other)).toHaveCount(0);
  await expect(other.getByRole("heading", { name: "Set up your plan", exact: true })).toBeVisible();
  const kept = await page.evaluate(() => localStorage.getItem("cashflow-access-token"));
  expect(kept === realToken, "The real tab kept its own token").toBe(true);
  await page.evaluate(() => localStorage.clear());

  // The real account survived all of it.
  await page.reload();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign in to cashflow/ }).click();
  await expect(page.getByRole("heading", { name: "Set up your plan", exact: true })).toBeVisible();
  await deleteAccount(page);
});

test("the item form explains failures and never mixes up items", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Try with sample data" }).click();
  await expect(page.locator(".metric-card").first()).toBeVisible();
  const form = page.locator("form.item-form");
  const add = page.getByRole("button", { name: /Add item/ });

  // A refused change is explained inside the form.
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await page.getByRole("button", { name: "Edit Car insurance" }).click();
  await form.getByLabel("Amount").fill("99999999999999");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByRole("alert")).toHaveText(/^Amount:/);
  await expect(form.getByRole("alert")).toBeInViewport();

  // Closing it does not turn the next new item into a copy.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Add bill/ }).click();
  await expect(form.getByLabel("Name")).toHaveValue("");
  await expect(form.getByRole("alert")).toHaveCount(0);

  // Nothing closes the form while it is saving.
  let release = () => {};
  await page.route("**/bills", async (route) => {
    if (route.request().method() === "POST") await new Promise<void>((done) => (release = done));
    await route.continue();
  });
  await form.getByLabel("Name").fill("Haircut");
  await form.getByLabel("Amount").fill("30");
  await form.getByRole("button", { name: "Save and project" }).click();
  await expect(form.getByRole("button", { name: "Saving…" })).toBeVisible();
  for (let press = 0; press < 4; press += 1) await page.keyboard.press("Escape");
  await expect(form).toBeVisible();

  // When only the reload fails, the page says that the item was saved, and a new form is free to use.
  let fail = () => {};
  await page.route("**/projection?*", async (route) => {
    await new Promise<void>((done) => (fail = done));
    await route.abort();
  });
  release();
  await expect(form).toHaveCount(0);
  await page.getByRole("button", { name: "Projection", exact: true }).click();
  await add.click();
  await expect(form.getByRole("button", { name: "Save and project" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  fail();
  await expect(page.getByText(/Your item was saved, but the new projection/)).toBeVisible();

  // A form that is still saving stays locked when an earlier save finishes loading the plan.
  await page.unroute("**/projection?*");
  let finishLoad = () => {};
  await page.route(
    "**/projection?*",
    async (route) => {
      await new Promise<void>((done) => (finishLoad = done));
      await route.continue();
    },
    { times: 1 },
  );
  for (const name of ["First", "Second"]) {
    release = () => {};
    await add.click();
    await form.getByLabel("Name").fill(name);
    await form.getByLabel("Amount").fill("10");
    await form.getByRole("button", { name: "Save and project" }).click();
    await expect(form.getByRole("button", { name: "Saving…" })).toBeVisible();
    if (name === "Second") break;
    release();
    await expect(form).toHaveCount(0);
  }
  const loaded = page.waitForResponse("**/projection?*");
  finishLoad();
  await loaded;
  await page.waitForTimeout(300);
  await expect(form.getByRole("button", { name: "Saving…" })).toBeDisabled();
  release();
  await expect(form).toHaveCount(0);
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit Second" })).toHaveCount(1);
});
