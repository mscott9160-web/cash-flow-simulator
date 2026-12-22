import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { sharePlan } from "./sample";
import { signUp, startPlan } from "./start";

/** A day from now in the browser's own time zone, as the date fields take it. */
const daysAhead = (page: Page, days: number) =>
  page.evaluate((days) => {
    const day = new Date();
    day.setDate(day.getDate() + days);
    return day.toLocaleDateString("en-CA");
  }, days);

// An account rather than the sample, because the hosted suite is close to the server's limit on samples.
const openPlan = sharePlan(async (page) => {
  await signUp(page, `export-${crypto.randomUUID()}@example.com`);
  const pay = { name: "Pay", amount: "900", often: "BIWEEKLY", date: await daysAhead(page, 5) };
  const rent = { name: "Rent", amount: "700", often: "MONTHLY", date: await daysAhead(page, 10) };
  await startPlan(page, "1200", pay, rent);
});
const SLOW = "This is taking longer than usual. Keep this page open and do not press again.";
const FAILED = "Could not make the file. Check your connection and try again.";
const SPREADSHEET = "**/export.xlsx";

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Keep your account in your hands", exact: true }),
  ).toBeVisible();
}

const spreadsheetButton = (page: Page) =>
  page.getByRole("button", { name: /Export a spreadsheet|Making the file/ });

/** Checks the message is on the page once, in a live region, so a screen reader hears it once. */
async function expectDone(page: Page, text: string) {
  await expect(page.getByText(text, { exact: true })).toHaveCount(1);
  await expect(page.getByRole("status").filter({ hasText: text })).toHaveCount(1);
  await expect(page.getByRole("status").filter({ hasText: text })).toHaveText(text);
}

/** The day in the browser's own time zone, which can differ from the server's. */
const browserDay = (page: Page) =>
  page.evaluate(() => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, "0"))
      .join("-");
  });

test.describe("in a browser 14 hours ahead of UTC", () => {
  // Its date is a day after the UTC date for most of the day, so a name from the UTC date would show.
  test.use({ timezoneId: "Pacific/Kiritimati" });

  test("the plan downloads as an Excel file named with the local date", async ({ page }) => {
    await page.clock.install();
    await openPlan(page);
    await openSettings(page);
    await expect(spreadsheetButton(page)).toHaveAccessibleDescription(
      "An Excel file of your income, bills and next 90 days. Opens in Excel, Google Sheets or Numbers.",
    );

    // Held for longer than a slow save, to see the button wait and the slow-save message stay away.
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(SPREADSHEET, async (route) => {
      await released;
      await route.continue();
    });
    const download = page.waitForEvent("download");
    await spreadsheetButton(page).click();
    await expect(spreadsheetButton(page)).toHaveText("Making the file…");
    await expect(spreadsheetButton(page)).toBeDisabled();
    await page.clock.runFor(11_000);
    await expect(page.getByText(SLOW)).toHaveCount(0);
    await expect(page.getByText(/downloaded/)).toHaveCount(0); // Not before it is.
    release();

    const file = await download;
    expect(file.suggestedFilename()).toBe(`cash-flow-plan-${await browserDay(page)}.xlsx`);
    const bytes = await readFile(await file.path());
    expect(bytes.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004"); // A ZIP file, as every .xlsx is.
    expect(bytes.length).toBeGreaterThan(4000);
    // The names of the parts inside a ZIP are stored as plain text.
    expect(bytes.includes("xl/workbook.xml")).toBe(true);
    await expect(spreadsheetButton(page)).toHaveText(/Export a spreadsheet/);
    await expect(spreadsheetButton(page)).toBeEnabled();
    await expect(spreadsheetButton(page)).toBeFocused();
    await expect(page.getByText(FAILED)).toHaveCount(0);
    await expectDone(page, "Spreadsheet downloaded");
  });
});

test("a spreadsheet that cannot be made is explained, without moving the focus", async ({
  page,
}) => {
  await openPlan(page);
  await openSettings(page);
  let tries = 0;
  await page.route(SPREADSHEET, (route) => {
    tries += 1;
    return route.fulfill({
      status: 500,
      headers: { "Access-Control-Allow-Origin": "*" },
      body: "Internal Server Error",
    });
  });
  let downloads = 0;
  page.on("download", () => (downloads += 1));

  await spreadsheetButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: FAILED })).toBeVisible();
  await expect(spreadsheetButton(page)).toBeFocused();
  await expect(spreadsheetButton(page)).toBeEnabled();
  expect(tries).toBe(1); // A failed export is not sent again by itself.
  expect(downloads).toBe(0);
  await expect(page.getByText(/downloaded/)).toHaveCount(0);

  // Trying again after the problem is gone works, and clears the message.
  await page.unroute(SPREADSHEET);
  const download = page.waitForEvent("download");
  await spreadsheetButton(page).click();
  expect((await download).suggestedFilename()).toMatch(/^cash-flow-plan-\d{4}-\d{2}-\d{2}\.xlsx$/);
  await expect(page.getByText(FAILED)).toHaveCount(0);
  await expectDone(page, "Spreadsheet downloaded");
});

test("the full copy still downloads as JSON", async ({ page }) => {
  await openPlan(page);
  await openSettings(page);
  const button = page.getByRole("button", { name: /Export a full copy \(JSON\)/ });
  await expect(button).toHaveAccessibleDescription(
    "Every detail, for moving your plan or keeping a backup.",
  );
  const download = page.waitForEvent("download");
  await button.click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^cashflow-account-\d+\.json$/);
  const data = JSON.parse(await readFile(await file.path(), "utf8")) as {
    incomes: unknown[];
    bills: unknown[];
  };
  expect(data.incomes.length).toBeGreaterThan(0);
  expect(data.bills.length).toBeGreaterThan(0);
  await expectDone(page, "Full copy downloaded");

  // The next export replaces the message instead of adding another.
  const next = page.waitForEvent("download");
  await spreadsheetButton(page).click();
  await next;
  await expectDone(page, "Spreadsheet downloaded");
  await expect(page.getByText("Full copy downloaded")).toHaveCount(0);
});
