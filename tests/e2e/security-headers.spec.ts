import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { securityHeaders } from "../../securityHeaders";
import { signUp, startPlan } from "./start";

/*
 * Locally this opens the production build that `vite preview` serves (playwright.config.ts), because
 * the dev server leaves the policy out. The hosted suite opens the staging site, so it checks what
 * Render actually sends. Other hosts (the AWS demo) send their own headers, so only the checks of
 * render.yaml itself run there.
 */
const hosted = process.env.STAGING_WEB_URL;
const servedByRender = !hosted || new URL(hosted).hostname.endsWith(".onrender.com");
const NOT_RENDER = "The headers are set in render.yaml, so only the Render site sends them";
test.use({ baseURL: hosted ?? `http://127.0.0.1:${process.env.E2E_PREVIEW_PORT}` });
const apiUrl =
  process.env.STAGING_API_URL ?? `http://127.0.0.1:${process.env.E2E_BACKEND_PORT ?? "8000"}`;

/** The static site's VITE_API_URL and headers from render.yaml, read line by line. */
function hostedSite() {
  const text = readFileSync(new URL("../../render.yaml", import.meta.url), "utf8");
  const blocks = text.replace(/\r\n/g, "\n").split(/\n {2}- /);
  const site = blocks.find((block) => /^ {4}name: cash-flow-simulator-staging-web$/m.test(block));
  if (!site) throw new Error("render.yaml has no cash-flow-simulator-staging-web service");
  const viteApiUrl = /- key: VITE_API_URL\n +value: (\S+)\n/.exec(site)?.[1];
  const list = /\n {4}headers:\n((?: {6}.*\n)*)/.exec(site)?.[1] ?? "";
  const unquote = (value: string) => (value.startsWith('"') ? JSON.parse(value) : value);
  const headers = [...list.matchAll(/ {6}- path: (.+)\n {8}name: (.+)\n {8}value: (.+)\n/g)].map(
    ([, path, name, value]) => ({ path, name, value: unquote(value) }),
  );
  // Anything the pattern above skipped would be a header the comparison never sees.
  expect(headers, "every entry under headers").toHaveLength(list.split("- path:").length - 1);
  return { viteApiUrl, headers };
}

/**
 * Collects every policy violation the page reports, across reloads. The browser reports one
 * violation twice: as an event on the page and as a console error.
 */
async function watchPolicy(page: Page) {
  const violations: string[] = [];
  await page.exposeFunction("reportViolation", (seen: string) => violations.push(seen));
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (event) =>
      (window as unknown as { reportViolation: (seen: string) => void }).reportViolation(
        `event: ${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`,
      ),
    ),
  );
  page.on("console", (message) => {
    if (message.type() === "error" && /Content.Security.Policy/i.test(message.text()))
      violations.push(`console: ${message.text()}`);
  });
  return violations;
}

/**
 * Render may send a header of its own as well as the same one from render.yaml, which arrives as
 * "value, value". Split on whole copies, because Permissions-Policy has commas of its own.
 */
function copiesOf(value: string, actual = "") {
  const copies = Math.max(actual.split(value).length - 1, 1);
  return Array<string>(copies).fill(value).join(", ");
}

test("render.yaml sends the headers in securityHeaders.ts to every path", () => {
  const { viteApiUrl, headers } = hostedSite();
  expect(viteApiUrl).toBeDefined();
  expect(headers).toEqual(
    Object.entries(securityHeaders(viteApiUrl!)).map(([name, value]) => ({
      path: "/*",
      name,
      value,
    })),
  );
});

test("the hosted policy lets the website reach the API in its VITE_API_URL and nothing else", () => {
  const { viteApiUrl, headers } = hostedSite();
  const policy = headers.find(({ name }) => name === "Content-Security-Policy")?.value ?? "";
  const connect = policy.split("; ").find((directive) => directive.startsWith("connect-src "));
  expect(viteApiUrl).toMatch(/^https:\/\//);
  expect(connect).toBe(`connect-src 'self' ${new URL(viteApiUrl!).origin}`);
});

test("the page, its scripts and its styles are served with the headers", async ({
  page,
  request,
}) => {
  test.skip(!servedByRender, NOT_RENDER);
  const expected = Object.entries(securityHeaders(apiUrl)).map(([name, value]) => [
    name.toLowerCase(),
    value,
  ]);
  const response = await page.goto("/");
  const files = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>("script[src], link[href]")]
      .map((tag) => ("src" in tag ? tag.src : tag.href))
      .filter((address) => new URL(address).origin === location.origin),
  );
  expect(files.length, "the page loads scripts and styles of its own").toBeGreaterThan(1);
  const served = [response!, ...(await Promise.all(files.map((file) => request.get(file))))];
  for (const answer of served) {
    expect(answer.status(), answer.url()).toBe(200);
    const headers = answer.headers();
    for (const [name, value] of expected) {
      const label = `${name} on ${answer.url()}`;
      // Two policies would both apply, so the policy must be exactly the one in securityHeaders.ts.
      if (name === "content-security-policy") expect.soft(headers[name], label).toBe(value);
      else expect.soft(headers[name], label).toBe(copiesOf(value, headers[name]));
    }
  }
});

test("the policy blocks an inline script, and both kinds of report are heard", async ({ page }) => {
  test.skip(!servedByRender, NOT_RENDER);
  const violations = await watchPolicy(page);
  await page.goto("/");
  const inline = "document.documentElement.dataset.inline = 'ran'";
  const hash = createHash("sha256").update(inline).digest("base64");
  await page.evaluate((text) => {
    const script = document.createElement("script");
    script.textContent = text;
    document.head.append(script);
  }, inline);
  // Waits for both, so neither can arrive after the check.
  await expect
    .poll(() => violations)
    .toEqual(
      expect.arrayContaining([
        "event: script-src-elem blocked inline",
        expect.stringMatching(new RegExp(`^console: .*sha256-${hash.replace(/[+/]/g, "\\$&")}`)),
      ]),
    );
  expect(violations).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.dataset.inline)).toBeUndefined();
});

test("signing up, the plan, the chart and both exports work within the policy", async ({
  page,
  request,
}) => {
  test.skip(!servedByRender, NOT_RENDER);
  const violations = await watchPolicy(page);
  await page.addInitScript(() => localStorage.setItem("cashflow-theme", "dark"));
  await signUp(page, `headers-${crypto.randomUUID()}@example.com`);
  // public/theme.js ran: the inline script it replaced would have been blocked.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  const day = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 5);
    return date.toLocaleDateString("en-CA");
  });
  await startPlan(page, "1200", { name: "Pay", amount: "900", often: "BIWEEKLY", date: day });
  // React sets these positions through the DOM, which the policy allows without inline styles.
  const positioned = page.locator(".gridline[style]").first();
  await expect(positioned).toBeVisible();
  expect(await positioned.evaluate((line) => getComputedStyle(line).top)).not.toBe("auto");

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  for (const [button, done, file] of [
    ["Export a spreadsheet", "Spreadsheet downloaded", /\.xlsx$/],
    ["Export a full copy (JSON)", "Full copy downloaded", /\.json$/],
  ] as const) {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: button }).click();
    expect((await download).suggestedFilename()).toMatch(file);
    await expect(page.getByText(done, { exact: true })).toBeVisible();
  }

  expect(violations).toEqual([]);

  const token = await page.evaluate(() => localStorage.getItem("cashflow-access-token"));
  const deleted = await request.delete(new URL("/api/v1/users/me", apiUrl).href, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(deleted.status()).toBe(204);
});

test("the sample plan opens within the policy", async ({ page }) => {
  // The hosted suite is close to the server's limit on sample plans (see sample.ts).
  test.skip(Boolean(hosted), "Counts toward the hosted limit on sample plans");
  const violations = await watchPolicy(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Try with sample data" }).click();
  await expect(page.getByRole("button", { name: "Update balance" })).toBeVisible();
  await expect(page.getByText(/^Sample data:/)).toBeVisible();
  expect(violations).toEqual([]);
});
