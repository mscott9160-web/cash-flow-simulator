import { expect, test, type Page } from "@playwright/test";
import { openTab, openUiPlan, type Tab } from "./uiPlan";

/*
 * Screenshot baselines for the main screens, so a visual change is seen before it lands.
 * Fonts draw differently on each system, so the baselines are made and compared only on Linux in
 * CI. Elsewhere these tests are skipped; set VISUAL_BASELINES=1 to run them on a Linux machine.
 * To make new baselines after an intended change, see "Screenshot baselines" in docs/PROGRESS.md.
 */
test.skip(
  process.platform !== "linux" || !(process.env.CI || process.env.VISUAL_BASELINES),
  "Screenshot baselines are compared on Linux in CI only",
);
// The same time zone and language everywhere, so dates and amounts are written the same way.
test.use({ timezoneId: "UTC", locale: "en-US" });

const WIDTHS = [1440, 390, 320];
const HEIGHT = 900;

async function snap(page: Page, name: string) {
  // Nothing is still moving or loading when the picture is taken.
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
}

for (const width of WIDTHS)
  for (const tab of ["Projection", "Bills", "How it works", "Settings"] satisfies Tab[])
    test(`${tab} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: HEIGHT });
      await openUiPlan(page, "light");
      await openTab(page, tab);
      await snap(page, `${tab.toLowerCase().replaceAll(" ", "-")}-${width}`);
    });

for (const width of [1440, 390]) {
  test(`Projection in the dark theme at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: HEIGHT });
    await openUiPlan(page, "dark");
    await snap(page, `projection-dark-${width}`);
  });

  test(`Projection in high contrast at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: HEIGHT });
    await page.emulateMedia({ forcedColors: "active" });
    await openUiPlan(page, "light");
    await snap(page, `projection-forced-colors-${width}`);
  });
}
