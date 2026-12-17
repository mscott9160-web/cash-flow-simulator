import { expect, test } from "@playwright/test";
import { chartBalance, isAmount, plainAmount } from "../../src/money";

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

for (const [typed, plain, clear] of [
  ["1200.50", "1200.50", true],
  ["1,200.50", "1200.50", true],
  ["$1,200.50", "1200.50", true],
  [" $ 20 ", "20", true],
  ["1,234,567", "1234567", true],
  [".5", ".5", true],
  ["-$1,200", "-1200", true],
  ["\u2212300", "-300", true],
  ["1200,50", "1200,50", false],
  ["1,20", "1,20", false],
  ["12,34,567", "12,34,567", false],
  ["1.200,50", "1.200,50", false],
  ["1.005", "1.005", false],
  ["1e3", "1e3", false],
  ["", "", false],
] as const)
  test(`the typed amount "${typed}" is ${clear ? "accepted" : "refused"}`, () => {
    expect(plainAmount(typed)).toBe(plain);
    expect(isAmount(typed)).toBe(clear);
  });
