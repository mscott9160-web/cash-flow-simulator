import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as phoneApp from "../../mobile/whatIf";
import * as web from "../../src/whatIf";
import { base, oneDay, pay, phone, plan, rent, TODAY } from "./plans";

const copies = { web, phoneApp };
const JAN_4 = "2027-01-04";
const DEC_28 = "2026-12-28";
const MAR_15 = "2027-03-15";
const short = plan(TODAY, 700, [phone, rent, pay]);
const old = plan("2026-12-10", 1000, [
  ["2026-12-11", -980],
  ["2026-12-14", 900],
]);

type Days = { date: string; closing_balance: string | number }[];
type Result = [lowest: number, lowDate: string, daysBelowZero: number, safe: number];
type Row = [Days, string, string, string, before: Result, after: Result, verdict: web.Verdict];

const now: Result = [240, DEC_28, 0, 140];
const rows: Row[] = [
  [base, "100", "140", TODAY, now, [100, DEC_28, 0, 0], "stays"],
  [base, "100", "200", TODAY, now, [40, DEC_28, 0, 0], "belowCushion"],
  [base, "100", "300", TODAY, now, [-60, DEC_28, 7, 0], "belowZero"],
  [base, "100", "200", JAN_4, now, now, "stays"],
  [base, "100", "1100", JAN_4, now, [40, JAN_4, 0, 0], "belowCushion"],
  [base, "100", "200", DEC_28, now, [40, DEC_28, 0, 0], "belowCushion"],
  [base, "300", "50", TODAY, [240, DEC_28, 0, 0], [190, DEC_28, 0, 0], "alreadyBelowCushion"],
  [base, "300", "300", TODAY, [240, DEC_28, 0, 0], [-60, DEC_28, 7, 0], "belowZero"],
  [short, "0", "100", TODAY, [-60, DEC_28, 7, 0], [-160, DEC_28, 7, 0], "alreadyBelowZero"],
  [short, "0", "100", "2027-01-10", [-60, DEC_28, 7, 0], [-60, DEC_28, 7, 0], "alreadyBelowZero"],
  [old, "100", "900", TODAY, [920, TODAY, 0, 820], [20, TODAY, 0, 0], "belowCushion"],
  [base, "0", "2000", MAR_15, [240, DEC_28, 0, 240], [-860, MAR_15, 1, 0], "belowZero"],
  [
    oneDay("1000000.10"),
    "0",
    "1000000",
    TODAY,
    [1000000.1, TODAY, 0, 1000000.1],
    [0.1, TODAY, 0, 0.1],
    "stays",
  ],
  [oneDay("4.35"), "0", "4.35", TODAY, [4.35, TODAY, 0, 4.35], [0, TODAY, 0, 0], "stays"],
];
const problems: [price: string, date: string, problem: ReturnType<typeof web.purchaseProblem>][] = [
  ...["", "0", "0.00", "-5", "1.234", "1200,50", "1000000000000", ".", "1e3", " 5"].map(
    (price): [string, string, "price"] => [price, TODAY, "price"],
  ),
  ["5", "", "date"],
  ["5", "soon", "date"],
  ["5", "2027-02-30", "date"],
  ["5", "2026-12-15", "early"],
  ["5", "2027-03-16", "late"],
  [".99", TODAY, null],
  ["5.", TODAY, null],
  ["999999999999.99", MAR_15, null],
];

const summary = ({ lowest, lowDate, daysBelowZero, safe }: web.Outlook): Result => [
  lowest,
  lowDate,
  daysBelowZero,
  safe.amount,
];

for (const [copy, { purchaseProblem, whatIf }] of Object.entries(copies)) {
  rows.forEach(([days, cushion, price, date, before, after, verdict], index) =>
    test(`${copy} what if, example ${index + 1}`, () => {
      const result = whatIf(days, TODAY, cushion, price, date)!;
      expect(summary(result.before)).toEqual(before);
      expect(summary(result.after)).toEqual(after);
      expect(result.verdict).toBe(verdict);
    }),
  );
  test(`${copy} what if, no days left and unusable purchases`, () => {
    expect(whatIf(plan("2026-09-17", 1000, []), TODAY, "0", "5", TODAY)).toBeNull();
    expect(whatIf([], TODAY, "0", "5", TODAY)).toBeNull();
    for (const [price, date, problem] of problems)
      expect(purchaseProblem(base, TODAY, price, date), `${price} on ${date}`).toBe(problem);
    expect(purchaseProblem([], TODAY, "5", TODAY)).toBe("late");
  });
}

test("the web and phone copies are the same", () => {
  for (const name of [
    "safeToSpend",
    "whatIf",
    "twiceAMonth",
    "suggestion",
    "answer",
    "paidEarly",
    "quietDays",
  ])
    expect(readFileSync(`mobile/${name}.ts`, "utf8")).toBe(readFileSync(`src/${name}.ts`, "utf8"));
});
