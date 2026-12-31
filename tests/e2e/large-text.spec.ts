import { expect, test, type Page } from "@playwright/test";
import { openTab, openUiPlan, TABS } from "./uiPlan";

/*
 * Someone who sets a large text size (here a 32px root font, twice the usual) on a small phone
 * screen (320px wide) can still use every tab.
 */
async function openLarge(page: Page) {
  await page.setViewportSize({ width: 320, height: 800 });
  await openUiPlan(page, "light");
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const tab of TABS)
  test(`at a 32px text size and 320px wide, ${tab} does not scroll sideways`, async ({ page }) => {
    // Known issue: the 90-day chart panel and the suggestion panel are about 34px too wide here.
    // The polish item "an easier phone-width dashboard" (DECISIONS.md) fixes them and removes this line.
    test.fail(tab === "Projection", "The chart and suggestion panels are too wide at this size");
    await openLarge(page);
    await openTab(page, tab);
    expect(await sideways(page)).toBe(0);
  });

test("at a 32px text size and 320px wide, no tab name is cut off", async ({ page }) => {
  await openLarge(page);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  for (const button of await nav.getByRole("button").all()) {
    const name = (await button.textContent())?.trim();
    // The whole label is inside its button and on the screen, not hidden by overflow.
    const clipped = await button.evaluate((element) => {
      const outer = element.getBoundingClientRect();
      const parts = [...element.querySelectorAll("*"), element].filter(
        (part) => part.textContent?.trim() && part.getClientRects().length,
      );
      return parts.some((part) => {
        const style = getComputedStyle(part);
        const cut =
          part.scrollWidth > part.clientWidth + 1 &&
          ["hidden", "clip"].includes(style.overflowX) &&
          part.clientWidth > 0;
        const inner = part.getBoundingClientRect();
        return (
          cut ||
          inner.left < outer.left - 1 ||
          inner.right > outer.right + 1 ||
          inner.right > document.documentElement.clientWidth + 1
        );
      });
    });
    expect.soft(clipped, `the ${name} tab is cut off`).toBe(false);
    await expect.soft(button, `the ${name} tab is on the screen`).toBeInViewport({ ratio: 1 });
  }
});

test("all visible text is at least 12px", async ({ page }) => {
  // Fails today: some labels are 10-11px. The polish item "text that grows with the person's text
  // size, with nothing under 12px" (DECISIONS.md) raises them and removes this line.
  test.fail(true, "Some labels are 10px or 11px; the text-size polish item fixes them");
  await page.setViewportSize({ width: 390, height: 900 });
  await openUiPlan(page, "light");
  const small: string[] = [];
  for (const tab of TABS) {
    await openTab(page, tab);
    const found = await page.evaluate(() =>
      [...document.body.querySelectorAll<HTMLElement>("*")].flatMap((element) => {
        const text = [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent)
          .join("")
          .trim();
        if (!text || !element.checkVisibility()) return [];
        const size = parseFloat(getComputedStyle(element).fontSize);
        // Text that is visually hidden for screen readers has no size on the screen.
        const box = element.getBoundingClientRect();
        if (box.width <= 1 || box.height <= 1) return [];
        return size < 12 ? [`${size}px: ${text.slice(0, 40)}`] : [];
      }),
    );
    small.push(...found.map((entry) => `${tab}, ${entry}`));
  }
  expect(small).toEqual([]);
});
