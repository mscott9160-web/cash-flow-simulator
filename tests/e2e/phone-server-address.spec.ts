import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
// Named imports, because the phone app is not an ES module package.
import { appConfig, buildAddressProblem } from "../../mobile/app.config";
import { appServerAddress, DEVELOPMENT_ADDRESS } from "../../mobile/serverAddress";

// Made-up addresses. Only the staging one is real, and it is read from eas.json.
const eas = JSON.parse(readFileSync(new URL("../../mobile/eas.json", import.meta.url), "utf8")) as {
  build: Record<string, { env?: Record<string, string> }>;
};
const stagingAddress = eas.build.staging.env?.EXPO_PUBLIC_API_URL;

test.describe("a phone build needs a server address", () => {
  test("production without an address does not build", () => {
    expect(buildAddressProblem("production", undefined)).toContain(
      "requires a server address for release builds",
    );
    expect(buildAddressProblem("production", "  ")).toContain(
      "requires a server address for release builds",
    );
  });

  test("production with an http address does not build", () => {
    expect(buildAddressProblem("production", "http://api.example.com")).toContain(
      "requires an https:// server address",
    );
  });

  test("production with an address that is not usable does not build", () => {
    expect(buildAddressProblem("production", "api.example.com")).toContain("not a web address");
    expect(buildAddressProblem("production", "https://localhost:8000")).toContain(
      "on this computer",
    );
    expect(buildAddressProblem("production", "https://127.0.0.1")).toContain("on this computer");
    expect(buildAddressProblem("production", "https://someone:secret@api.example.com")).toContain(
      "user name or password",
    );
  });

  test("production with an https address builds", () => {
    expect(buildAddressProblem("production", "https://api.example.com")).toBeUndefined();
  });

  test("preview is checked like production", () => {
    expect(buildAddressProblem("preview", undefined)).toContain(
      "requires a server address for release builds",
    );
    expect(buildAddressProblem("preview", "https://api.example.com")).toBeUndefined();
  });

  test("staging builds with its address from eas.json", () => {
    expect(stagingAddress).toMatch(/^https:\/\//);
    expect(buildAddressProblem("staging", stagingAddress)).toBeUndefined();
  });

  test("development and builds outside EAS are not checked", () => {
    expect(buildAddressProblem("development", undefined)).toBeUndefined();
    // The phone tests build the app this way, with a server on the test computer.
    expect(buildAddressProblem(undefined, "http://10.0.2.2:8000")).toBeUndefined();
    expect(buildAddressProblem(undefined, undefined)).toBeUndefined();
  });

  test("the Expo config stops a production build without an address", () => {
    const before = { ...process.env };
    const config = { name: "Cashflow", slug: "cash-flow-simulator" };
    try {
      process.env.EAS_BUILD_PROFILE = "production";
      delete process.env.EXPO_PUBLIC_API_URL;
      expect(() => appConfig({ config } as Parameters<typeof appConfig>[0])).toThrow(
        "requires a server address for release builds",
      );
      process.env.EXPO_PUBLIC_API_URL = "https://api.example.com";
      expect(appConfig({ config } as Parameters<typeof appConfig>[0])).toBe(config);
    } finally {
      process.env = before;
    }
  });
});

test.describe("the phone app picks its server address", () => {
  test("a set address is used in every kind of build", () => {
    expect(appServerAddress("https://api.example.com", false)).toBe("https://api.example.com");
    expect(appServerAddress("http://10.0.2.2:8000", false)).toBe("http://10.0.2.2:8000");
    expect(appServerAddress("http://192.168.1.20:8000", true)).toBe("http://192.168.1.20:8000");
  });

  test("only a development run falls back to this computer", () => {
    expect(appServerAddress(undefined, true)).toBe(DEVELOPMENT_ADDRESS);
    expect(appServerAddress(undefined, false)).toBeUndefined();
    expect(appServerAddress("", false)).toBeUndefined();
  });
});
