import { expect, test } from "@playwright/test";
import {
  calendarMonths,
  cellAmount,
  dayLabel,
  dayStatus,
  itemsText,
  monthGrid,
  monthName,
  monthSummary,
} from "../../src/calendar";
import { plan } from "./plans";

const statusRows: [
  name: string,
  closing: string | number,
  cushion: string | number,
  expected: string,
][] = [
  ["below zero", "-0.01", "0", "short"],
  ["exactly $0 with no cushion", "0.00", "0", "ok"],
  ["exactly $0 with a cushion", "0", "100", "tight"],
  ["under the cushion", "99.99", "100", "tight"],
  ["exactly the cushion", "100.00", "100", "ok"],
  ["above the cushion", 100.01, 100, "ok"],
  ["below zero with a cushion", -5, "100", "short"],
  ["no cushion", "1", "0", "ok"],
  ["a cushion of $0.00", "0.50", "0.00", "ok"],
  ["cents are exact", "4.35", "4.36", "tight"],
];

for (const [name, closing, cushion, expected] of statusRows)
  test(`day status, ${name}`, () => {
    expect(dayStatus(closing, cushion)).toBe(expected);
  });

/** The dates in each week row, with "" for a square from another month. */
const rows = (month: string, days = plan(`${month}-01`, 100, [])) =>
  monthGrid(days, month, 0).map((week) => week.map((cell) => cell?.date.slice(8) ?? ""));

test("a month that starts on a Sunday has no empty squares before it", () => {
  // August 2027 starts on a Sunday and ends on a Tuesday.
  const weeks = rows("2027-08");
  expect(weeks[0]).toEqual(["01", "02", "03", "04", "05", "06", "07"]);
  expect(weeks.at(-1)).toEqual(["29", "30", "31", "", "", "", ""]);
  expect(weeks).toHaveLength(5);
});

test("a month that starts on a Saturday fills six weeks", () => {
  // May 2027 starts on a Saturday and has 31 days.
  const weeks = rows("2027-05");
  expect(weeks[0]).toEqual(["", "", "", "", "", "", "01"]);
  expect(weeks.at(-1)).toEqual(["30", "31", "", "", "", "", ""]);
  expect(weeks).toHaveLength(6);
});

test("a leap February has 29 days and a plain one has 28", () => {
  expect(rows("2028-02").flat().filter(Boolean).at(-1)).toBe("29");
  expect(rows("2027-02").flat().filter(Boolean).at(-1)).toBe("28");
  // February 2026 starts on a Sunday and ends on a Saturday: exactly four rows.
  expect(rows("2026-02")).toHaveLength(4);
});

test("days the plan does not cover are outside", () => {
  const days = plan("2026-12-16", 100, []); // Ends on March 15, 2027.
  const december = monthGrid(days, "2026-12", 0).flat();
  expect(december.find((cell) => cell?.date === "2026-12-15")?.status).toBe("outside");
  expect(december.find((cell) => cell?.date === "2026-12-15")?.projected).toBeNull();
  expect(december.find((cell) => cell?.date === "2026-12-16")?.status).toBe("ok");
  const march = monthGrid(days, "2027-03", 0).flat();
  expect(march.find((cell) => cell?.date === "2027-03-15")?.status).toBe("ok");
  expect(march.find((cell) => cell?.date === "2027-03-16")?.status).toBe("outside");
  expect(calendarMonths(days)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
});

test("the grid uses the same days, not new ones", () => {
  const days = plan("2026-12-16", 100, [["2026-12-20", -150]]);
  const cell = monthGrid(days, "2026-12", 50)
    .flat()
    .find((found) => found?.date === "2026-12-20");
  expect(cell?.projected).toBe(days[4]);
  expect(cell?.status).toBe("short");
});

const summaryRows: [name: string, events: [string, number][], cushion: string, expected: string][] =
  [
    ["no short days", [], "0", "December: no short days"],
    ["one day below zero", [["2026-12-31", -200]], "0", "December: 1 day below zero"],
    [
      "below zero and under the cushion",
      [
        ["2026-12-25", -60],
        ["2026-12-28", -100],
      ],
      "50",
      "December: 4 days below zero, 3 under your cushion",
    ],
    ["only under the cushion", [["2026-12-30", -60]], "50", "December: 2 days under your cushion"],
  ];

for (const [name, events, cushion, expected] of summaryRows)
  test(`month summary, ${name}`, () => {
    expect(monthSummary(plan("2026-12-16", 100, events), "2026-12", cushion)).toBe(expected);
  });

test("only days in the month count toward its summary", () => {
  const days = plan("2026-12-16", 100, [["2027-01-02", -200]]);
  expect(monthSummary(days, "2026-12", 0)).toBe("December: no short days");
  expect(monthSummary(days, "2027-01", 0)).toBe("January: 30 days below zero");
});

const amounts: [value: string | number, expected: string][] = [
  ["212.40", "$212"],
  ["-340", "−$340"],
  ["0", "$0"],
  ["-0.40", "$0"],
  ["999.40", "$999"],
  ["999.60", "$1k"],
  ["1234", "$1.2k"],
  ["-1250", "−$1.3k"],
  ["2500000", "$2.5M"],
];

for (const [value, expected] of amounts)
  test(`a cell shows ${value} as ${expected}`, () => {
    expect(cellAmount(value)).toBe(expected);
  });

const bill = { kind: "bill" as const };
const income = { kind: "income" as const };

test("labels count income and bills", () => {
  expect(itemsText([])).toBe("no scheduled items");
  expect(itemsText([bill, bill])).toBe("2 bills");
  expect(itemsText([income, bill])).toBe("1 income, 1 bill");
  expect(itemsText([income, income])).toBe("2 incomes");
});

test("a day's label says the date, balance, status and items", () => {
  expect(dayLabel({ date: "2027-03-02", closing_balance: "212", events: [bill, bill] }, 300)).toBe(
    "Tuesday, March 2: $212, under your cushion, 2 bills",
  );
  expect(dayLabel({ date: "2027-03-03", closing_balance: "-340.5", events: [] }, 0)).toBe(
    "Wednesday, March 3: -$340.50, below zero, no scheduled items",
  );
  expect(dayLabel({ date: "2027-03-04", closing_balance: "900", events: [income] }, 0)).toBe(
    "Thursday, March 4: $900, OK, 1 income",
  );
  expect(monthName("2027-03")).toBe("March 2027");
});
