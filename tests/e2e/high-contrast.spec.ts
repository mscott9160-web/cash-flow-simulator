import { expect, test } from "@playwright/test";
import { shareSample } from "./sample";

const openSample = shareSample();

test("high contrast mode and full storage keep the app usable", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Sign in to/ })).toHaveCSS(
    "border-top-width",
    "1px",
  );
  await openSample(page);

  // The chart uses the colors the person chose in Windows, not the theme's.
  const [line, text] = await page.evaluate(() => {
    const path = document.querySelector(".chart .line-fill")!;
    return [getComputedStyle(path).stroke, getComputedStyle(document.body).color];
  });
  expect(line).toBe(text);
  // The line under the current page's name.
  const marker = await page
    .locator(".nav-item.active")
    .evaluate((tab) => getComputedStyle(tab, "::after").backgroundColor);
  expect(marker).toBe(text);

  // The selected type looks different from the other one.
  await page.getByRole("button", { name: /Add item/ }).click();
  const background = (name: string) =>
    page
      .locator("form.item-form .segmented")
      .getByRole("button", { name, exact: true })
      .evaluate((button) => getComputedStyle(button).backgroundColor);
  expect(await background("Bill")).not.toBe(await background("Income"));
  // So does the chosen answer, and the two lists keep their outlines.
  await page.getByLabel("Recurrence").selectOption("SEMI_MONTHLY");
  await expect(page.getByLabel("Second day")).toHaveCSS("border-top-width", "1px");
  await expect(page.getByRole("radio", { name: "No, only on its date" })).toHaveCSS(
    "appearance",
    "auto",
  );
  await page.keyboard.press("Escape");

  // A purchase that was tried keeps its outlines: the fields, the button, and the result's divider.
  await page.getByRole("button", { name: "What if I buy this?" }).click();
  await page.getByLabel("Price").fill("10");
  await page.getByRole("button", { name: "Show the effect" }).click();
  for (const part of ["dialog input", "dialog .primary-button", ".purchase-result"])
    await expect(page.locator(part).first()).toHaveCSS("border-top-width", "1px");
  await page.keyboard.press("Escape");

  // The calendar keeps each day's status in its borders and marks, not its colors.
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const style = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((day) => {
        const style = getComputedStyle(day);
        return `${style.borderTopStyle} ${style.borderTopWidth} ${style.borderBottomStyle}`;
      });
  const ok = await style(".calendar-day.ok");
  await expect(page.locator(".calendar-day.ok .calendar-mark").first()).toHaveText("✓");
  for (const status of ["short", "tight"])
    if (await page.locator(`.calendar-day.${status}`).count())
      expect(await style(`.calendar-day.${status}`)).not.toBe(ok);
  const dot = page.locator(".calendar-dot").first();
  if (await dot.count())
    expect(await dot.evaluate((part) => getComputedStyle(part).backgroundColor)).toBe(text);
  // The week rows do the same.
  await page.getByRole("button", { name: "Week", exact: true }).click();
  const okRow = await style(".week-row.ok");
  for (const status of ["short", "tight"])
    if (await page.locator(`.week-row.${status}`).count())
      expect(await style(`.week-row.${status}`)).not.toBe(okRow);
  await page.getByRole("button", { name: "List", exact: true }).click();

  // A theme still applies when the browser has no room to save it.
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("radio", { name: "Dusk" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dusk");
});
