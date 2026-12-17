import { expect, test, type Page } from "@playwright/test";
import { shareSample } from "./sample";

// The approved colors. Once mobile/theme.ts exists, import its palettes here instead of this table,
// and every check below also keeps the website and the phone app the same.
const palettes: Record<string, Record<string, string>> = {
  light: {
    page: "#F4F1E8",
    panel: "#FBFAF5",
    tint: "#E5EDE0",
    dangerTint: "#F7E5DF",
    ink: "#20251F",
    muted: "#606050",
    accent: "#38654C",
    danger: "#A04030",
    onAccent: "#FFFFFF",
    card: "#38654C",
    onCard: "#FFFFFF",
    control: "#808070",
    line: "#DEDDD3",
    scrim: "#20251F55",
  },
  dark: {
    page: "#101810",
    panel: "#202820",
    tint: "#203020",
    dangerTint: "#402020",
    ink: "#F0F0E0",
    muted: "#B0B0A0",
    accent: "#90D0A0",
    danger: "#F0A090",
    onAccent: "#101810",
    card: "#305040",
    onCard: "#F0F0E0",
    control: "#809080",
    line: "#405040",
    scrim: "#000000AA",
  },
  ocean: {
    page: "#E0F0F0",
    panel: "#F0F8FF",
    tint: "#D0E0F0",
    dangerTint: "#F0E0E0",
    ink: "#102030",
    muted: "#405060",
    accent: "#005090",
    danger: "#A03030",
    onAccent: "#FFFFFF",
    card: "#104070",
    onCard: "#FFFFFF",
    control: "#608090",
    line: "#B0C0D0",
    scrim: "#10203066",
  },
  dusk: {
    page: "#181020",
    panel: "#282038",
    tint: "#302848",
    dangerTint: "#402030",
    ink: "#F0E8F8",
    muted: "#C0B0D0",
    accent: "#D0B0FF",
    danger: "#FFA0A0",
    onAccent: "#181020",
    card: "#503080",
    onCard: "#FFFFFF",
    control: "#9080B0",
    line: "#504068",
    scrim: "#000000AA",
  },
};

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
    for (const tab of ["Settings", "Assumptions", "Income", "Bills", "Projection"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      expect.soft(await faintText(page), `${name}, ${tab}`).toEqual([]);
    }
    for (const opener of ["Update balance", /cushion$/, /Add item/, /Below zero/]) {
      await page.getByRole("button", { name: opener }).first().click();
      expect.soft(await faintText(page), `${name}, ${opener}`).toEqual([]);
      await page.keyboard.press("Escape");
    }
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
