import { expect, test } from "@playwright/test";
import { safeToSpend as phoneApp } from "../../mobile/safeToSpend";
import { safeToSpend as web } from "../../src/safeToSpend";

const copies = { web, phoneApp };

const TODAY = "2026-12-16";

function addDays(date: string, days: number) {
  const result = new Date(`${date}T12:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/** The 90 closing balances the server would send, worked out in whole cents. */
function plan(start: string, balance: number, events: [date: string, amount: number][]) {
  let cents = Math.round(balance * 100);
  return Array.from({ length: 90 }, (_, index) => {
    const date = addDays(start, index);
    for (const [day, amount] of events) if (day === date) cents += Math.round(amount * 100);
    return { date, closing_balance: (cents / 100).toFixed(2) };
  });
}

const phone: [string, number] = ["2026-12-18", -60];
const rent: [string, number] = ["2026-12-28", -700];
const pay: [string, number] = ["2027-01-04", 900];
const base = plan(TODAY, 1000, [phone, rent, pay]);
const lastDate = "2027-03-15";
const oneDay = (closing_balance: string | number) => [{ date: TODAY, closing_balance }];

type Row = [
  name: string,
  days: { date: string; closing_balance: string | number }[],
  cushion: string | number,
  expected: ReturnType<typeof web>,
];

const rows: Row[] = [
  ["1: room left", base, "100", { amount: 140, shortfall: 0, lowDate: "2026-12-28", lastDate }],
  ["2: no cushion", base, "0", { amount: 240, shortfall: 0, lowDate: "2026-12-28", lastDate }],
  [
    "3: exactly at the cushion",
    base,
    "240.00",
    { amount: 0, shortfall: 0, lowDate: "2026-12-28", lastDate },
  ],
  [
    "4: below the cushion",
    base,
    "300",
    { amount: 0, shortfall: 60, lowDate: "2026-12-28", lastDate },
  ],
  [
    "5: a bill today counts",
    plan(TODAY, 1000, [[TODAY, -90], phone, rent, pay]),
    "100",
    { amount: 50, shortfall: 0, lowDate: "2026-12-28", lastDate },
  ],
  [
    "6: rent moved to payday",
    plan(TODAY, 1000, [phone, ["2027-01-04", -700], pay]),
    "100",
    { amount: 840, shortfall: 0, lowDate: "2026-12-18", lastDate },
  ],
  [
    "7: a low day in the past is ignored",
    plan("2026-12-10", 1000, [
      ["2026-12-11", -980],
      ["2026-12-14", 900],
    ]),
    "100",
    { amount: 820, shortfall: 0, lowDate: TODAY, lastDate: "2027-03-09" },
  ],
  [
    "8: already below zero",
    plan(TODAY, -20.5, [["2026-12-18", -10]]),
    "0",
    { amount: 0, shortfall: 30.5, lowDate: "2026-12-18", lastDate },
  ],
  ["9: the plan ended yesterday", plan("2026-09-17", 1000, [["2026-12-15", -100]]), "100", null],
  [
    "10: today is the last day",
    plan("2026-09-18", 1000, [["2026-12-15", -100]]),
    "100",
    { amount: 800, shortfall: 0, lowDate: TODAY, lastDate: TODAY },
  ],
  [
    "11: part of a cent is rounded down",
    oneDay("100.005"),
    "0",
    { amount: 100, shortfall: 0, lowDate: TODAY, lastDate: TODAY },
  ],
  // Plain decimals would be slightly off here, which can lose or gain a cent.
  [
    "cents are exact",
    oneDay("1.10"),
    "1",
    { amount: 0.1, shortfall: 0, lowDate: TODAY, lastDate: TODAY },
  ],
  [
    "cents are exact below the cushion",
    oneDay(4.35),
    "4.36",
    { amount: 0, shortfall: 0.01, lowDate: TODAY, lastDate: TODAY },
  ],
  [
    "the largest balance is exact",
    oneDay("999999999999.99"),
    "0.01",
    { amount: 999999999999.98, shortfall: 0, lowDate: TODAY, lastDate: TODAY },
  ],
  ["no projection", [], "0", null],
];

for (const [copy, safeToSpend] of Object.entries(copies))
  for (const [name, days, cushion, expected] of rows)
    test(`${copy} safe to spend, ${name}`, () => {
      expect(safeToSpend(days, TODAY, cushion)).toEqual(expected);
    });
