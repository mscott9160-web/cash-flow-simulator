import { expect, test } from "@playwright/test";
import * as phoneApp from "../../mobile/answer";
import * as web from "../../src/answer";
import { safeToSpend } from "../../src/safeToSpend";
import { addDays, oneDay, plan, TODAY } from "./plans";

const every = (days: number, first: string, amount: number) =>
  Array.from({ length: Math.ceil(90 / days) }, (_, index): [string, number] => [
    addDays(first, index * days),
    amount,
  ]);
/** The plan in the spec. February 28 is a Sunday, so that rent counts on March 1. */
const example = (rent: number) =>
  plan(TODAY, 620, [
    ...every(7, TODAY, -100),
    ...every(14, "2026-12-23", 900),
    ["2026-12-28", -rent],
    ["2027-01-28", -rent],
    ["2027-03-01", -rent],
  ]);

const shown = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const money = (amount: number) => `${amount < 0 ? "-" : ""}$${Math.abs(amount)}`;
const ENDED = "Update your balance to see what is ahead.";
const NO_BILLS = "Add your bills to see if your balance could go below $0.";
const NO_INCOME = " You have not added any income yet.";
const old = plan(addDays(TODAY, -10), 100, [
  [addDays(TODAY, -8), -150],
  [addDays(TODAY, -2), 200],
]);

const rows: [about: string, days: typeof old, incomes: number, bills: number, text: string][] = [
  [
    "rent of $700",
    example(700),
    1,
    2,
    "Your balance stays at or above $0 through Mar 15. Its lowest point is $520, on Dec 16.",
  ],
  [
    "rent of $1,500",
    example(1500),
    1,
    2,
    "Your balance could go below $0 on Dec 28. Its lowest point is -$480, on Mar 1.",
  ],
  ["only a balance", plan(TODAY, 620, []), 0, 0, NO_BILLS],
  ["income but no bills", plan(TODAY, 620, []), 1, 0, NO_BILLS],
  ["no bills and already below $0", plan(TODAY, -5, []), 0, 0, NO_BILLS],
  [
    "bills but no income",
    plan(TODAY, 100, [["2026-12-20", -100]]),
    0,
    1,
    `Your balance stays at or above $0 through Mar 15. Its lowest point is $0, on Dec 20.${NO_INCOME}`,
  ],
  [
    "below $0 with no income",
    plan(TODAY, 100, [["2026-12-20", -150]]),
    0,
    1,
    `Your balance could go below $0 on Dec 20. Its lowest point is -$50, on Dec 20.${NO_INCOME}`,
  ],
  [
    "days before today do not count",
    old,
    1,
    1,
    "Your balance stays at or above $0 through Mar 5. Its lowest point is $150, on Dec 16.",
  ],
  ["the plan is over", plan(addDays(TODAY, -90), 100, []), 1, 1, ENDED],
  ["the plan is over, with no bills", plan(addDays(TODAY, -90), 100, []), 0, 0, ENDED],
  ["no days", [], 1, 1, ENDED],
  [
    "only today is left",
    oneDay("12"),
    1,
    1,
    "Your balance stays at or above $0 through Dec 16. Its lowest point is $12, on Dec 16.",
  ],
];

const rent = { name: "Rent" };
const everyday = { name: "Everyday spending" };
const missing: [incomes: number, bills: { name: string }[], parts: web.SetupPart[]][] = [
  [0, [], ["Pay", "Bills", "Everyday spending"]],
  [1, [], ["Bills", "Everyday spending"]],
  [0, [rent], ["Pay", "Everyday spending"]],
  [1, [everyday], ["Bills"]],
  [1, [{ name: "everyday spending " }], ["Bills"]],
  [0, [everyday, rent], ["Pay"]],
  [1, [rent, everyday], []],
];

test("the examples match the spec's other numbers", () => {
  expect(safeToSpend(example(700), TODAY, 0)!.amount).toBe(520);
  expect(example(1500).filter((day) => Number(day.closing_balance) < 0)).toHaveLength(17);
});

for (const [copy, app] of Object.entries({ web, phoneApp })) {
  for (const [about, days, incomes, bills, text] of rows)
    test(`${copy} answer, ${about}`, () => {
      const saved = { incomes: Array(incomes).fill({}), bills: Array(bills).fill({}) };
      expect(app.answerText(days, TODAY, saved, shown, money)).toBe(text);
    });
  test(`${copy} setup, what is missing`, () => {
    for (const [incomes, bills, parts] of missing)
      expect(app.missingParts(Array(incomes).fill({}), bills)).toEqual(parts);
  });
  test(`${copy} setup, finding a save whose reply was lost`, () => {
    const recurrence = { kind: "MONTHLY", anchor: "2026-12-28" };
    const none = { day_of_month: null, second_day_of_month: null };
    const sent = { name: " Rent ", amount: "700", recurrence };
    const saved = {
      item_id: 7,
      name: "Rent",
      amount: "700.00",
      recurrence: { ...recurrence, ...none },
    };
    expect(app.findLostSave([saved], [], sent)).toBe(saved);
    expect(app.findLostSave([saved], [7], sent), "it was there before").toBeUndefined();
    expect(app.findLostSave([], [], sent)).toBeUndefined();
    for (const change of [
      { name: "Rent 2" },
      { amount: "701" },
      { recurrence: { ...recurrence, kind: "WEEKLY" } },
      { recurrence: { ...recurrence, anchor: "2026-12-29" } },
      { recurrence: { ...recurrence, day_of_month: 5, second_day_of_month: 20 } },
    ])
      expect(app.findLostSave([saved], [], { ...sent, ...change })).toBeUndefined();
  });
}
