import AxeBuilder from "@axe-core/playwright";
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
  const rent = panel(page).getByRole("button", { name: /^Mon, Dec 28: / });
  await expect(rent.locator(".moved-tag")).toHaveText("Moved from Dec 26");
  await expect(rent).toHaveAccessibleName(
    "Mon, Dec 28: $240. Rent −$700, Moved from Dec 26. OK, 1 bill",
  );
  // A payment on its own date has no tag.
  const card = panel(page).getByRole("button", { name: /^Wed, Dec 30: / });
  await expect(card.locator(".moved-tag, .paid-tag")).toHaveCount(0);
});

test("the month marks a moved payment's day and names it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openUiPlan(page);
  await show(page, "Month");
  const day = panel(page).getByRole("button", { name: /^Monday, December 28: / });
  await expect(day.locator(".calendar-moved")).toHaveText("Moved");
  await expect(day).toHaveAccessibleName(
    "Monday, December 28: $240, Moved, OK, 1 bill. Rent, Moved from Dec 26",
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

test("at a 32px text size and 320px wide, no month day number or amount is cut off", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openUiPlan(page);
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  await show(page, "Month");
  for (const month of ["December 2026", "January 2027"]) {
    await expect(panel(page).locator(".calendar h3")).toHaveText(month);
    const cut = await panel(page)
      .locator(".calendar-grid")
      .evaluate((grid) =>
        [...grid.querySelectorAll(".calendar-day")].flatMap((cell) => {
          const outer = cell.getBoundingClientRect();
          return [...cell.querySelectorAll<HTMLElement>(".calendar-number, .calendar-amount")]
            .filter((part) => part.offsetParent !== null)
            .filter((part) => {
              const inner = part.getBoundingClientRect();
              return (
                part.scrollWidth > part.clientWidth + 1 ||
                inner.left < outer.left - 0.5 ||
                inner.right > outer.right + 0.5
              );
            })
            .map((part) => part.textContent);
        }),
      );
    expect(cut, month).toEqual([]);
    const smallestNumber = await panel(page)
      .locator(".calendar-number")
      .evaluateAll((numbers) =>
        Math.min(...numbers.map((n) => parseFloat(getComputedStyle(n).fontSize))),
      );
    expect(smallestNumber).toBeGreaterThanOrEqual(12);
    await panel(page).getByRole("button", { name: "Next month" }).click();
  }
});

/*
 * axe on the Week and Month views, in both themes: the week with today, the week with the moved payment
 * and the days below zero, and the months with rounded amounts ($1k, $1.6k). Label in Name
 * (label-content-name-mismatch) is an experimental axe rule, so it is asked for by name.
 */
const WCAG_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const problems = async (page: Page) => {
  const found = [];
  for (const builder of [
    new AxeBuilder({ page }).include("section.activity").withTags(WCAG_AA),
    new AxeBuilder({ page }).include("section.activity").withRules(["label-content-name-mismatch"]),
  ]) {
    const results = await builder.analyze();
    found.push(
      ...results.violations.map((violation) => ({
        rule: violation.id,
        targets: violation.nodes.map((node) => node.target.join(" ")),
      })),
    );
  }
  return found;
};
for (const theme of ["light", "dark"])
  for (const view of ["Week", "Month"] as const)
    test(`the ${view.toLowerCase()} has no axe issues in the ${theme} theme`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openUiPlan(page, theme);
      await show(page, view);
      const next = panel(page).getByRole("button", { name: `Next ${view.toLowerCase()}` });
      const shown = view === "Week" ? [0, 2] : [0, 1];
      for (let step = 0; step <= shown[1]; step++) {
        if (shown.includes(step)) {
          const heading = await panel(page).locator(".calendar h3").textContent();
          expect(await problems(page), heading!).toEqual([]);
        }
        if (step < shown[1]) await next.click();
      }
    });
