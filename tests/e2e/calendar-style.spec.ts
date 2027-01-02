import { expect, test, type Page } from "@playwright/test";
import { openUiPlan } from "./uiPlan";

/*
 * The Week and Month views look like the list of days: headings and money in Georgia, controls in the sans
 * font, nothing under 12px, and the same "Moved from" tag. The made-up plan has Rent due on Saturday,
 * December 26, paid on Monday the 28th.
 */
test.use({ timezoneId: "UTC", locale: "en-US" });

const panel = (page: Page) => page.locator("section.activity");
const show = (page: Page, view: "Week" | "Month") =>
  panel(page)
    .getByRole("group", { name: "Show days as" })
    .getByRole("button", { name: view })
    .click();
const font = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return { family: style.fontFamily, size: parseFloat(style.fontSize) };
    });

/** The smallest text in the calendar, in pixels, counting only elements that hold text. */
const smallest = (page: Page) =>
  panel(page)
    .locator(".calendar")
    .evaluate((calendar) =>
      Math.min(
        ...[...calendar.querySelectorAll("*")]
          .filter((element) =>
            [...element.childNodes].some(
              (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim(),
            ),
          )
          .filter((element) => (element as HTMLElement).offsetParent !== null)
          .map((element) => parseFloat(getComputedStyle(element).fontSize)),
      ),
    );

test("the week shows a moved payment with the list's tag", async ({ page }) => {
  await openUiPlan(page);
  await show(page, "Week");
  await page.getByRole("button", { name: "Next week" }).click();
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(panel(page).locator(".calendar h3")).toHaveText("Week of Dec 27");
  const rent = panel(page).getByRole("button", { name: /^Monday, December 28: / });
  await expect(rent.locator(".moved-tag")).toHaveText("Moved from Dec 26");
  await expect(rent).toHaveAccessibleName(
    "Monday, December 28: $240, OK, 1 bill. Rent −$700, Moved from Dec 26",
  );
  // A payment on its own date has no tag.
  const card = panel(page).getByRole("button", { name: /^Wednesday, December 30: / });
  await expect(card.locator(".moved-tag, .paid-tag")).toHaveCount(0);
});

test("the month marks a moved payment's day and names it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openUiPlan(page);
  await show(page, "Month");
  const day = panel(page).getByRole("button", { name: /^Monday, December 28: / });
  await expect(day.locator(".calendar-moved")).toHaveText("Moved");
  await expect(day).toHaveAccessibleName(
    "Monday, December 28: $240, OK, 1 bill. Rent, Moved from Dec 26",
  );
  await expect(panel(page).locator(".calendar-moved")).toHaveCount(1);
});

for (const view of ["Week", "Month"] as const)
  test(`the ${view.toLowerCase()} uses the list's fonts and sizes`, async ({ page }) => {
    await openUiPlan(page);
    await show(page, view);
    // Headings and money in Georgia, controls in the sans font at 14px.
    expect((await font(page, ".calendar h3")).family).toMatch(/Georgia/);
    const money = await font(
      page,
      view === "Week" ? "button.week-row .week-balance" : ".calendar-amount",
    );
    expect(money.family).toMatch(/Georgia/);
    const todayButton = await font(page, ".calendar-today");
    expect(todayButton.family).not.toMatch(/Georgia/);
    expect(todayButton.size).toBe(14);
    expect(await smallest(page)).toBeGreaterThanOrEqual(12);
    // Part of the panel, as the list is, not a rounded card inside it.
    const card = await panel(page)
      .locator(".calendar")
      .evaluate((element) => getComputedStyle(element).borderRadius);
    expect(card).toBe("0px");
  });

test("at a 32px text size and 320px wide, the week and month do not scroll sideways", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openUiPlan(page);
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  for (const view of ["Week", "Month"] as const) {
    await show(page, view);
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways, view).toBe(0);
  }
});
