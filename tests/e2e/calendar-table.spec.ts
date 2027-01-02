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
  openingMonth,
  openingWeek,
  weekSummary,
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

// One run of days below zero is named by its first and last day. More than one run is counted instead.
const summaryRows: [name: string, events: [string, number][], cushion: string, expected: string][] =
  [
    [
      "no days below zero",
      [],
      "0",
      "In the month shown: no days below zero · lowest $100 on Dec 16",
    ],
    [
      "one day below zero",
      [["2026-12-31", -200]],
      "0",
      "In the month shown: below zero Dec 31 · lowest −$100 on Dec 31",
    ],
    [
      "one run, and days under the cushion",
      [
        ["2026-12-25", -60],
        ["2026-12-28", -100],
      ],
      "50",
      "In the month shown: below zero Dec 28–31 · lowest −$60 on Dec 28 · 3 under your cushion",
    ],
    [
      "two runs are counted",
      [
        ["2026-12-20", -150],
        ["2026-12-22", 200],
        ["2026-12-26", -300],
      ],
      "0",
      "In the month shown: below zero on 8 days · lowest −$150 on Dec 26",
    ],
    [
      "only under the cushion",
      [["2026-12-30", -60]],
      "50",
      "In the month shown: no days below zero · lowest $40 on Dec 30 · 2 under your cushion",
    ],
    [
      "the lowest is the first day it is reached, in cents",
      [["2026-12-20", -100.5]],
      "0",
      "In the month shown: below zero Dec 20–31 · lowest −$0.50 on Dec 20",
    ],
  ];

for (const [name, events, cushion, expected] of summaryRows)
  test(`month summary, ${name}`, () => {
    expect(monthSummary(plan("2026-12-16", 100, events), "2026-12", cushion)).toBe(expected);
  });

test("only days in the month count toward its summary", () => {
  const days = plan("2026-12-16", 100, [["2027-01-02", -200]]);
  expect(monthSummary(days, "2026-12", 0)).toBe(
    "In the month shown: no days below zero · lowest $100 on Dec 16",
  );
  expect(monthSummary(days, "2027-01", 0)).toBe(
    "In the month shown: below zero Jan 2–31 · lowest −$100 on Jan 2",
  );
  expect(monthSummary(days, "2027-06", 0)).toBe("");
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
  expect(itemsText([])).toBe("no payments");
  expect(itemsText([bill, bill])).toBe("2 bills");
  expect(itemsText([income, bill])).toBe("1 income, 1 bill");
  expect(itemsText([income, income])).toBe("2 incomes");
});

test("a day's label says the date, balance, status and items", () => {
  expect(dayLabel({ date: "2027-03-02", closing_balance: "212", events: [bill, bill] }, 300)).toBe(
    "Tuesday, March 2: $212, under your cushion, 2 bills",
  );
  expect(dayLabel({ date: "2027-03-03", closing_balance: "-340.5", events: [] }, 0)).toBe(
    "Wednesday, March 3: −$341 (−$340.50), below zero, no payments",
  );
  expect(dayLabel({ date: "2027-03-04", closing_balance: "900", events: [income] }, 0)).toBe(
    "Thursday, March 4: $900, OK, 1 income",
  );
  expect(monthName("2027-03")).toBe("March 2027");
});

test("a day's label starts its balance with what the cell shows, then the exact amount", () => {
  // So a voice-control user can say what they see, and a screen reader still hears every cent.
  const day = (closing_balance: string) => ({ date: "2027-03-04", closing_balance, events: [] });
  for (const [balance, said] of [
    ["240", "$240"],
    ["-160", "-$160"],
    ["1000", "$1k ($1,000)"],
    ["1640", "$1.6k ($1,640)"],
    ["-10500", "−$10.5k (−$10,500)"],
    ["212.40", "$212 ($212.40)"],
    ["0.4", "$0 ($0.40)"],
  ] as const)
    expect(dayLabel(day(balance), 0), balance).toContain(`Thursday, March 4: ${said}, `);
  expect(dayLabel(day("240"), 0, "", true)).toBe("Thursday, March 4: $240, Moved, OK, no payments");
});

test("today's label starts with Today, and no other day's does", () => {
  const day = { date: "2027-03-04", closing_balance: "900", events: [income] };
  expect(dayLabel(day, 0, "2027-03-04")).toBe("Today, Thursday, March 4: $900, OK, 1 income");
  expect(dayLabel(day, 0, "2027-03-05")).toBe("Thursday, March 4: $900, OK, 1 income");
});

// December 31, 2026 is a Thursday. A plan that starts then has one day in December and three in its first week.
const openingRows: [start: string, length: number, month: string, week: string][] = [
  ["2026-12-31", 90, "2027-01", "2027-01-03"],
  ["2026-12-25", 90, "2026-12", "2026-12-27"], // Seven days in December, two in its week.
  ["2026-12-26", 90, "2027-01", "2026-12-27"], // A Saturday: one day in its week, six in December.
  ["2026-12-16", 90, "2026-12", "2026-12-13"], // A Wednesday: four days in its week.
  ["2026-11-01", 90, "2026-11", "2026-11-01"], // A Sunday, the first of the month.
  ["2026-12-31", 1, "2026-12", "2026-12-27"], // Nothing later to open on.
  ["2026-12-31", 3, "2027-01", "2026-12-27"], // One week. Two of the three days are in January.
];

for (const [start, length, month, week] of openingRows)
  test(`a plan of ${length} days from ${start} opens on ${month} and the week of ${week}`, () => {
    const days = plan(start, 100, []).slice(0, length);
    expect(openingMonth(days)).toBe(month);
    expect(openingWeek(days)).toBe(week);
  });

// A period with a day below zero, or under the cushion, is never skipped, however few days it has.
const keptRows: [
  name: string,
  start: string,
  length: number,
  events: [string, number][],
  cushion: number,
  month: string,
  week: string,
][] = [
  // December 26 is a Saturday. Six days in December, with rent on the 28th: December stays.
  ["below zero on Dec 28", "2026-12-26", 90, [["2026-12-28", -1200]], 0, "2026-12", "2026-12-27"],
  [
    "below zero on the first day",
    "2026-12-31",
    90,
    [["2026-12-31", -1200]],
    0,
    "2026-12",
    "2026-12-27",
  ],
  // Below zero on Friday, January 1: the week of Dec 27 has it, December does not.
  ["below zero on Jan 1", "2026-12-31", 90, [["2027-01-01", -1200]], 0, "2027-01", "2026-12-27"],
  ["under the cushion", "2026-12-31", 90, [], 1500, "2026-12", "2026-12-27"],
  ["fine without a cushion", "2026-12-31", 90, [], 0, "2027-01", "2027-01-03"],
  // Fewer days next: December 30 and 31 against January 1, and one day in each week from Saturday, January 2.
  ["fewer days next month", "2026-12-30", 3, [], 0, "2026-12", "2026-12-27"],
  ["as few days next week", "2027-01-02", 2, [], 0, "2027-01", "2026-12-27"],
];

for (const [name, start, length, events, cushion, month, week] of keptRows)
  test(`opening, ${name}: ${month} and the week of ${week}`, () => {
    const days = plan(start, 1000, events).slice(0, length);
    expect(openingMonth(days, cushion)).toBe(month);
    expect(openingWeek(days, cushion)).toBe(week);
  });

test("a plan without days opens nowhere", () => {
  expect(openingMonth([])).toBe("");
  expect(openingWeek([])).toBe("");
});

test("each summary says it covers only its own week or month", () => {
  // Fine through January 3, then below zero from Monday, January 4.
  const days = plan("2026-12-31", 1015, [["2027-01-04", -1350]]);
  expect(weekSummary(days, "2026-12-27", 0)).toBe(
    "In the week shown: no days below zero · lowest $1,015 on Dec 31 · no payments",
  );
  expect(weekSummary(days, "2027-01-03", 0)).toBe(
    "In the week shown: below zero Jan 4–9 · lowest −$335 on Jan 4 · no payments",
  );
  expect(monthSummary(days, "2026-12", 0)).toBe(
    "In the month shown: no days below zero · lowest $1,015 on Dec 31",
  );
  expect(monthSummary(days, "2027-01", 0)).toBe(
    "In the month shown: below zero Jan 4–31 · lowest −$335 on Jan 4",
  );
});
