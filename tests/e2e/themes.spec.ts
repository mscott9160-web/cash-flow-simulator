import { expect, test, type Page } from "@playwright/test";
import { fonts, fontSizes, palettes as phone, radii, spacing } from "../../mobile/theme";
import { item, mockPlan } from "./mockPlan";
import { fill, heading, mockSetup, press, RENT } from "./mockSetup";
import { plan, rent, TODAY } from "./plans";
import { shareSample } from "./sample";

// The phone app has the approved colors, so every check below also keeps the two apps the same.
const palettes: Record<string, Record<string, string>> = phone;

const openSample = shareSample();
const names = ["Match device", "Light", "Dark", "Ocean", "Dusk"];

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
}

function choice(page: Page, name: string) {
  return page
    .getByRole("radiogroup", { name: "Choose your colors" })
    .getByRole("radio", { name, exact: true });
}

/** The page's background, as the palette writes it. */
function background(page: Page) {
  return page.evaluate(() => {
    const color = getComputedStyle(document.documentElement).backgroundColor;
    const parts = color.match(/\d+/g)!.map((part) => Number(part).toString(16).padStart(2, "0"));
    return `#${parts.join("").toUpperCase()}`;
  });
}

function contrast(first: string, second: string) {
  const [light, dark] = [first, second]
    .map((hex) => {
      const [red, green, blue] = [1, 3, 5].map((start) => {
        const part = parseInt(hex.slice(start, start + 2), 16) / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    })
    .sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * A size as a number and its unit, so ".875rem", "0.875rem" and "0.8750rem" are the same.
 * The production build shortens "0.875rem" to ".875rem", and a plain 0 may lose its unit.
 */
function sizeOf(value: string) {
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(rem|px)?$/.exec(value.trim());
  if (!match) return value;
  const number = Number(match[1]);
  return number === 0 ? "0" : `${number}${match[2] ?? ""}`;
}

// Locally also the production build (playwright.config.ts), whose CSS is minified: ".875rem".
const builds = [["the dev server", "/"]];
if (!process.env.STAGING_WEB_URL && process.env.E2E_PREVIEW_PORT)
  builds.push(["the production build", `http://127.0.0.1:${process.env.E2E_PREVIEW_PORT}/`]);

for (const [build, address] of builds)
  test(`the web and the phone have the same text sizes, spaces and corners, on ${build}`, async ({
    page,
  }) => {
    await page.goto(address);
    const expected = Object.fromEntries(
      [
        // The web writes text sizes in rem (16px to 1rem), so they follow the browser's text size.
        ...Object.entries(fontSizes).map(([name, size]) => [`--text-${name}`, `${size / 16}rem`]),
        ...Object.entries(spacing).map(([name, size]) => [`--space-${name}`, `${size}px`]),
        ...Object.entries(radii).map(([name, size]) => [`--radius-${name}`, `${size}px`]),
      ].map(([name, value]) => [name, sizeOf(value)]),
    );
    // Every token the web page has, so one that is only on the web is caught too.
    const onWeb = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return Object.fromEntries(
        [...document.styleSheets]
          .flatMap((sheet) => [...sheet.cssRules])
          .flatMap((rule) => (rule instanceof CSSStyleRule ? [...rule.style] : []))
          .filter((name) => /^--(text|space|radius)-/.test(name))
          .map((name) => [name, style.getPropertyValue(name).trim()]),
      );
    });
    expect(Object.keys(onWeb).length).toBeGreaterThan(0);
    expect(
      Object.fromEntries(Object.entries(onWeb).map(([name, value]) => [name, sizeOf(value)])),
    ).toEqual(expected);
    const serif = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--serif").trim(),
    );
    expect(serif.split(",")[0]).toBe(fonts.serif);
  });

for (const [theme, palette] of Object.entries(palettes))
  test(`${theme} colors match the palette and have enough contrast`, async ({ page }) => {
    await page.goto("/");
    await page.evaluate((name) => localStorage.setItem("cashflow-theme", name), theme);
    await page.reload();
    await expect.poll(() => background(page)).toBe(palette.page);
    const rendered = await page.evaluate((roles) => {
      const probe = document.body.appendChild(document.createElement("span"));
      const colors = roles.map((role) => {
        probe.style.color = `var(--${role.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)})`;
        const [red, green, blue, alpha] = getComputedStyle(probe).color.match(/[\d.]+/g)!;
        const parts = [red, green, blue].map(Number);
        if (alpha) parts.push(Math.round(Number(alpha) * 255));
        const hex = parts.map((part) => part.toString(16).padStart(2, "0")).join("");
        return [role, `#${hex.toUpperCase()}`];
      });
      probe.remove();
      return Object.fromEntries(colors);
    }, Object.keys(palette));
    expect(rendered).toEqual(palette);

    const pairs = [
      ["onAccent", "accent", 4.5],
      ["onAccent", "danger", 4.5],
      ["onCard", "card", 4.5],
      ...["page", "panel", "tint", "dangerTint"].flatMap((under) => [
        ...["ink", "muted", "accent", "danger"].map((text) => [text, under, 4.5]),
        ["control", under, 3],
      ]),
    ] as [string, string, number][];
    for (const [over, under, least] of pairs)
      expect
        .soft(contrast(rendered[over], rendered[under]), `${over} on ${under}`)
        .toBeGreaterThanOrEqual(least);
  });

/** Text on the screen, or in the open dialog, that is too faint for what is behind it. */
async function faintText(page: Page) {
  const found = await page.evaluate(() => {
    const hex = (color: string) =>
      `#${color
        .match(/\d+/g)!
        .slice(0, 3)
        .map((part) => Number(part).toString(16).padStart(2, "0"))
        .join("")}`;
    const root = document.querySelector("dialog[open]") ?? document.body;
    return [...root.querySelectorAll<HTMLElement>("*")].flatMap((element) => {
      const text = [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join("")
        .trim();
      const input = element instanceof HTMLInputElement ? element : null;
      const value = input?.value || input?.placeholder;
      const part = input && !input.value ? "::placeholder" : undefined;
      if (
        (!text && !value) ||
        !element.checkVisibility() ||
        element.matches(":disabled, :disabled *")
      )
        return [];
      let behind: Element | null = element;
      while (behind && /, 0(\.\d+)?\)$/.test(getComputedStyle(behind).backgroundColor))
        behind = behind.parentElement;
      const under = getComputedStyle(behind ?? document.documentElement).backgroundColor;
      return [[text || value, hex(getComputedStyle(element, part).color), hex(under)]];
    });
  });
  expect(found.length).toBeGreaterThan(3);
  return found.filter(([, color, under]) => contrast(color, under) < 4.5);
}

test("all text is readable in every theme", async ({ page }) => {
  test.slow();
  await openSample(page);
  await page.getByRole("button", { name: /View all days/ }).click();
  for (const name of names.slice(1)) {
    await openSettings(page);
    await choice(page, name).check();
    for (const tab of ["Settings", "How it works", "Income", "Bills", "Projection"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      expect.soft(await faintText(page), `${name}, ${tab}`).toEqual([]);
    }
    for (const opener of ["Update balance", /cushion$/, /Add item/, /, below zero$/]) {
      await page.getByRole("button", { name: opener }).first().click();
      expect.soft(await faintText(page), `${name}, ${opener}`).toEqual([]);
      await page.keyboard.press("Escape");
    }
    await page.getByRole("button", { name: "What if I buy this?" }).click();
    for (const price of ["", "50"]) {
      await page.getByLabel("Price").fill(price);
      await page.getByRole("button", { name: "Show the effect" }).click();
      expect.soft(await faintText(page), `${name}, purchase "${price}"`).toEqual([]);
    }
    await page.keyboard.press("Escape");
  }
  await openSettings(page);
  await page.getByRole("button", { name: "Sign out" }).first().click();
  for (const theme of Object.keys(palettes)) {
    await page.evaluate((saved) => localStorage.setItem("cashflow-theme", saved), theme);
    await page.reload();
    await page.getByRole("button", { name: "Sign in to cashflow" }).waitFor();
    expect.soft(await faintText(page), `${theme}, sign-in`).toEqual([]);
  }
});

test("a suggestion, unchosen days, and form errors are readable in every theme", async ({
  page,
}) => {
  const unchosen = {
    kind: "SEMI_MONTHLY",
    anchor: TODAY,
    day_of_month: null,
    second_day_of_month: null,
  } as const;
  for (const theme of Object.keys(palettes)) {
    await page.addInitScript((saved) => localStorage.setItem("cashflow-theme", saved), theme);
    await mockPlan(page, plan(TODAY, 300, [rent]), {
      bills: [item("bill", 1, "Rent", { flexibility: "FLEXIBLE", recurrence: unchosen })],
      moves: [
        {
          item_id: 1,
          bill_name: "Rent",
          original_date: "2026-12-28",
          new_date: "2026-12-31",
          after_min_balance: "-400",
          after_negative_days: 4,
        },
      ],
    });
    await expect(page.getByText("Things to check")).toBeVisible();
    expect.soft(await faintText(page), `${theme}, Projection`).toEqual([]);
    await page.getByRole("button", { name: "Choose days for Rent" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    expect.soft(await faintText(page), `${theme}, the form`).toEqual([]);
  }
});

test("the projection calendar and its day details are readable in every theme", async ({
  page,
}) => {
  // Fine, under the cushion and below zero, so every kind of day is on the screen.
  const days = plan(TODAY, 300, [["2026-12-18", -60], ["2026-12-20", -150], rent]);
  for (const theme of Object.keys(palettes)) {
    await page.addInitScript((saved) => localStorage.setItem("cashflow-theme", saved), theme);
    await mockPlan(page, days, { cushion: "100" });
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await expect(page.locator(".calendar-day.tight").first()).toBeVisible();
    await expect(page.locator(".calendar-day.today")).toHaveCount(1); // Its circle is checked too.
    expect.soft(await faintText(page), `${theme}, calendar`).toEqual([]);
    for (const day of ["December 16", "December 20", "December 28"]) {
      await page.getByRole("button", { name: new RegExp(`^(Today, )?\\w+, ${day}:`) }).click();
      expect.soft(await faintText(page), `${theme}, ${day}`).toEqual([]);
      await page.keyboard.press("Escape");
    }
    // The week: days before the plan, today, under the cushion and below zero.
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(page.locator(".week-today")).toHaveCount(1);
    expect.soft(await faintText(page), `${theme}, week of December 13`).toEqual([]);
    for (const week of ["Week of Dec 20", "Week of Dec 27"]) {
      await page.getByRole("button", { name: "Next week" }).click();
      await expect(page.locator(".calendar-heading h3")).toHaveText(week);
      expect.soft(await faintText(page), `${theme}, ${week}`).toEqual([]);
    }
  }
});

test("setup is readable in every theme", async ({ page }) => {
  for (const theme of Object.keys(palettes)) {
    await page.addInitScript((saved) => localStorage.setItem("cashflow-theme", saved), theme);
    await page.unrouteAll();
    await mockSetup(page);
    const expectReadable = async (about: string) =>
      expect.soft(await faintText(page), `${theme}, ${about}`).toEqual([]);
    await press(page, "Save and continue");
    await expectReadable("step 1");
    await fill(page, { Balance: "620" });
    await press(page, "Save and continue");
    await fill(page, { "How often": "Twice a month" });
    await press(page, "Save and add another");
    await expectReadable("step 2");
    await press(page, "Skip for now");
    await fill(page, RENT);
    await press(page, "Save and add another");
    await expect(page.getByText(/^Added:/)).toBeVisible();
    await expectReadable("step 3");
    await press(page, "Continue");
    await expect(heading(page, 4)).toBeVisible();
    await expectReadable("step 4");
    await press(page, "Skip for now");
    await expect(page.getByText("Finish setting up")).toBeVisible();
    await expectReadable("the card");
    await press(page, "Update balance");
    await page.getByLabel("Current balance").fill("5");
    await press(page, "Save balance");
    await page.getByLabel("No, or only some").check();
    await expectReadable("the balance question");
  }
});

test("a theme applies at once and survives a reload and signing out", async ({ page }) => {
  await openSample(page);
  await openSettings(page);
  await expect(choice(page, "Match device")).toBeChecked();
  for (const name of names.slice(1)) {
    await choice(page, name).check();
    expect(await background(page)).toBe(palettes[name.toLowerCase()].page);
  }
  // The keyboard moves between the choices, as in any radio group.
  await choice(page, "Dusk").press("ArrowUp");
  await expect(choice(page, "Ocean")).toBeFocused();
  expect(await background(page)).toBe(palettes.ocean.page);
  await choice(page, "Dusk").check();

  await page.reload();
  await expect.poll(() => background(page)).toBe(palettes.dusk.page);
  await openSettings(page);
  await expect(choice(page, "Dusk")).toBeChecked();
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  expect(await background(page)).toBe(palettes.dusk.page);

  // It is set before any of the app has loaded, so the page never shows another theme first.
  await page.route(/main\.tsx|assets\/.*\.js/, (route) => route.abort());
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dusk");
});

test("Match device follows the device, also after another theme or an unknown value", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openSample(page);
  expect(await background(page)).toBe(palettes.light.page);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await background(page)).toBe(palettes.dark.page);

  await openSettings(page);
  await choice(page, "Dusk").check();
  await page.emulateMedia({ colorScheme: "light" });
  expect(await background(page)).toBe(palettes.dusk.page);
  await choice(page, "Match device").check();
  expect(await background(page)).toBe(palettes.light.page);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await background(page)).toBe(palettes.dark.page);

  await page.evaluate(() => localStorage.setItem("cashflow-theme", "purple"));
  await page.reload();
  await expect.poll(() => background(page)).toBe(palettes.dark.page);
  await page.emulateMedia({ colorScheme: "light" });
  expect(await background(page)).toBe(palettes.light.page);
  await openSettings(page);
  await expect(choice(page, "Match device")).toBeChecked();
});

test("days below zero and paused items are not shown by color alone", async ({ page }) => {
  await openSample(page);
  const chart = page.locator(".chart");
  await expect(chart.getByText("Below zero", { exact: true })).toBeVisible();
  await expect(chart.getByText("$0", { exact: true })).toBeVisible();
  // The zone starts exactly on the zero line, and only points under it are squares.
  const top = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y;
  expect(Math.abs((await top(".negative-zone")) - (await top(".zero-line")))).toBeLessThan(1);
  await expect(chart.locator(".danger-point").first()).toHaveCSS("stroke-linecap", "square");

  await page.getByRole("button", { name: /View all days/ }).click();
  const negative = page.locator(".day-row", { hasText: "Below zero" });
  await expect(negative).toHaveCount(await page.locator(".day-row.danger").count());
  await expect(negative.first()).toContainText("-$");

  await page.getByRole("button", { name: "Bills", exact: true }).click();
  const status = page.locator(".item-status").first();
  const active = await status.evaluate((element) => getComputedStyle(element).color);
  await expect(status).toHaveText("Active");
  await page
    .getByRole("button", { name: /^Pause / })
    .first()
    .click();
  await expect(status).toHaveText("Paused");
  await expect(status).not.toHaveCSS("color", active);
  await page.getByRole("button", { name: /^Resume / }).click();
  await expect(status).toHaveText("Active");
});
