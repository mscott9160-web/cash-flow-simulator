import { expect, test, type Locator, type Page } from "@playwright/test";
import { shareSample } from "./sample";

const openSample = shareSample();
test.beforeEach(({ page }) => openSample(page));

test("no tab scrolls sideways at any width", async ({ page }) => {
  const tabs = page.getByRole("navigation", { name: "Main navigation" }).getByRole("button");
  for (const width of [320, 390, 600, 768, 801, 880, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of ["Projection", "Income", "Bills", "How it works", "Settings"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      await expect(page.getByRole("heading", { name: tab, exact: true })).toBeVisible();
      const [scrollWidth, clientWidth] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect.soft(scrollWidth, `${tab} at ${width}px`).toBeLessThanOrEqual(clientWidth);
    }
    for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Projection", exact: true }).click();
    await page.getByRole("button", { name: "What if I buy this?" }).click();
    await page.getByLabel("Price").fill("1234567.89");
    await page.getByRole("button", { name: "Show the effect" }).click();
    const sideways = await page
      .locator("dialog form")
      .evaluate((form) => form.scrollWidth - form.clientWidth);
    expect.soft(sideways, `purchase form at ${width}px`).toBe(0);
    await page.keyboard.press("Escape");
  }
});

test("a long name without spaces wraps in the list", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  const name = page.locator(".saved-item strong").first();
  await name.evaluate((element) => (element.textContent = "W".repeat(30)));
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sideways).toBe(0);
});

/** Opens with the keyboard, keeps it inside, and gives it back on Escape and on a click outside. */
async function expectKeyboardDialog(page: Page, opener: Locator, dialog: Locator) {
  await opener.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button").first()).toBeFocused();
  for (let press = 0; press < 5; press += 1) {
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
  await expect(opener).toBeFocused();

  await opener.click();
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
}

test("the shortfall details work from the keyboard", async ({ page }) => {
  await page.getByRole("button", { name: /View all days/ }).click();
  const day = page.locator(".day-row.danger").first();
  const dialog = page.getByRole("dialog");
  await expectKeyboardDialog(page, day, dialog);
  await day.click();
  await expect(dialog).toContainText("Closing balance");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(day).toBeFocused();
});

test("deleting the recommended bill does not warn about it when the reload fails", async ({
  page,
}) => {
  await expect(page.getByRole("button", { name: "Apply this change" }).first()).toBeVisible();
  await page.route("**/projection?*", (route) => route.abort());
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await page.getByRole("button", { name: "Delete Car insurance" }).click();
  await page.getByRole("button", { name: "Delete item" }).click();
  await expect(page.getByText(/Car insurance was deleted, but the new projection/)).toBeVisible();
  await page.getByRole("button", { name: "Projection", exact: true }).click();
  await expect(page.getByText(/This bill is no longer in your plan/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply this change" })).toHaveCount(0);
});

test("deleting an item works from the keyboard and shows its own failures", async ({ page }) => {
  for (const [tab, add] of [
    ["Bills", "Add bill"],
    ["Income", "Add income"],
  ]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    const items = page.locator(".saved-item");
    const count = await items.count();
    const opener = items.first().getByRole("button", { name: /^Delete / });
    const name = (await opener.getAttribute("aria-label"))!;
    const dialog = page.getByRole("dialog", { name });
    await expectKeyboardDialog(page, opener, dialog);

    // It stays open while deleting, so a late failure is still seen, and only here.
    await page.route("**/api/v1/accounts/*/*/*", async (route) => {
      if (route.request().method() !== "DELETE") return route.fallback();
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.fulfill({ status: 500, json: { detail: "Synthetic failure" } });
    });
    await opener.press("Enter");
    await dialog.getByRole("button", { name: "Delete item" }).click();
    for (let press = 0; press < 4; press += 1) await page.keyboard.press("Escape");
    await expect(dialog.getByRole("alert")).toHaveText("Synthetic failure");
    expect(await dialog.evaluate((element) => element.matches(":modal"))).toBe(true);
    await expect(page.locator(".error-notice")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Delete item" })).toBeFocused();
    await page.unroute("**/api/v1/accounts/*/*/*");

    // It leaves the list at once, not only when the plan has loaded again.
    let load = () => {};
    await page.route(
      "**/projection?*",
      async (route) => {
        await new Promise<void>((done) => (load = done));
        await route.continue();
      },
      { times: 1 },
    );
    await dialog.getByRole("button", { name: "Delete item" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: add })).toBeFocused();
    await expect(items).toHaveCount(count - 1);
    const loaded = page.waitForResponse("**/projection?*");
    load();
    await loaded;
    await expect(page.getByRole("button", { name: add })).toBeFocused();
  }
});

test("editing or pausing an item gives the keyboard back to its button", async ({ page }) => {
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  const edit = page.getByRole("button", { name: /^Edit / }).first();
  await edit.press("Enter");
  await page.getByRole("button", { name: "Save changes" }).press("Enter");
  await expect(page.getByText("Changes saved to your account").first()).toBeVisible();
  await expect(edit).toBeFocused();

  await page
    .getByRole("button", { name: /^Pause / })
    .first()
    .press("Enter");
  const resume = page.getByRole("button", { name: /^Resume / });
  await expect(resume).toBeFocused();
  await resume.press("Enter");
  await expect(resume).toHaveCount(0);
});
