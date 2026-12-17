import { expect, test } from "@playwright/test";
import { chartBalance } from "../../src/money";

for (const [value, expected] of [
  [0, "$0"],
  [950, "$950"],
  [999.99, "$999.99"],
  [999.999, "$1k"],
  [1000, "$1k"],
  [12_340, "$12.3k"],
  [999_940, "$999.9k"],
  [999_999, "$1M"],
  [1_000_000, "$1M"],
  [999_999_999, "$1B"],
  [1_000_000_000, "$1B"],
  [999_999_999_999.99, "$1T"],
] as const)
  test(`the chart writes ${value} as ${expected}`, () => {
    expect(chartBalance(value)).toBe(expected);
    if (value) expect(chartBalance(-value)).toBe(`-${expected}`);
  });
