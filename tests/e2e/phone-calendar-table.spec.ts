import { expect, test } from "@playwright/test";
import type { ProjectedDay } from "../../mobile/api";
import {
  calendarMonths,
  cellAmount,
  dayLabel,
  fitsInCell,
  numberShrink,
  dayStatus,
  itemCount,
  longDate,
  monthGrid,
  monthSummary,
  monthTitle,
  openingMonth,
  openingWeek,
  STATUS,
  calendarWeeks,
  eventAmount,
  rowDate,
  weekGrid,
  weekOf,
  weekRowLabel,
  weekSummary,
  weekTitle,
} from "../../mobile/calendar";

// Made-up days and amounts only.

const short = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function day(date: string, closing: number, kinds: ("income" | "bill")[] = []): ProjectedDay {
  return {
    date,
    opening_balance: "100.00",
    closing_balance: closing.toFixed(2),
    events: kinds.map((kind, index) => ({
      name: `${kind} ${index}`,
      amount: kind === "bill" ? "-10.00" : "10.00",
      source_date: date,
      posted_date: date,
      kind,
    })),
  };
}

/** Consecutive days from a start, one closing balance each. */
function run(start: string, closings: number[]) {
  const [year, month, date] = start.split("-").map(Number);
  return closings.map((closing, index) => {
    const at = new Date(Date.UTC(year, month - 1, date + index));
    return day(at.toISOString().slice(0, 10), closing);
  });
}

test.describe("a day's status on the phone", () => {
  for (const [closing, cushion, status] of [
    [-0.01, 100, "short"],
    [-340, 0, "short"],
    [0, 0, "ok"], // Exactly $0 is not below zero.
    [0, 100, "tight"],
    [99.99, 100, "tight"],
    [100, 100, "ok"], // Exactly the cushion is enough.
    [5, 0, "ok"], // No cushion, nothing is tight.
    [5, -50, "ok"],
  ] as const)
    test(`${closing} with a ${cushion} cushion is ${status}`, async () => {
      expect(dayStatus(closing, cushion)).toBe(status);
      expect(dayStatus(closing.toFixed(2), cushion.toFixed(2))).toBe(status);
    });
  test("without a cushion given, only below zero is short", async () => {
    expect([dayStatus("-1"), dayStatus("0"), dayStatus("1")]).toEqual(["short", "ok", "ok"]);
  });
  test("every state has its own mark and words", async () => {
    const marks = Object.values(STATUS).map(({ mark }) => mark);
    expect(new Set(marks).size).toBe(3);
    expect(STATUS.short.words).toBe("Below zero");
    expect(STATUS.tight.words).toBe("Under your cushion");
  });
});

test.describe("the month grid on the phone", () => {
  const dates = (weeks: ReturnType<typeof monthGrid>) =>
    weeks.map((week) => week.map((cell) => cell?.day ?? 0));

  test("a month starting on a Sunday has no empty days before it", async () => {
    const weeks = monthGrid("2026-11", []); // November 1, 2026 is a Sunday.
    expect(dates(weeks)[0]).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(dates(weeks).at(-1)).toEqual([29, 30, 0, 0, 0, 0, 0]);
  });
  test("a month starting on a Saturday has six empty days before it", async () => {
    const weeks = monthGrid("2027-05", []); // May 1, 2027 is a Saturday.
    expect(dates(weeks)[0]).toEqual([0, 0, 0, 0, 0, 0, 1]);
    expect(weeks).toHaveLength(6);
    expect(dates(weeks).at(-1)).toEqual([30, 31, 0, 0, 0, 0, 0]);
  });
  test("a leap February has 29 days", async () => {
    const days = monthGrid("2028-02", []).flat().filter(Boolean);
    expect(days).toHaveLength(29);
    expect(days.at(-1)?.date).toBe("2028-02-29");
  });
  test("a February that fills exactly four weeks", async () => {
    expect(monthGrid("2026-02", [])).toHaveLength(4); // Starts on a Sunday, 28 days.
  });
  test("every row is a full week", async () => {
    for (const month of ["2026-11", "2027-05", "2028-02", "2027-03"])
      for (const week of monthGrid(month, [])) expect(week).toHaveLength(7);
  });
  test("days before the plan starts and after it ends are outside", async () => {
    const days = run("2027-03-10", [50, 50, 50]);
    const cells = monthGrid("2027-03", days, 0)
      .flat()
      .filter((cell) => cell !== null);
    const statuses = Object.fromEntries(cells.map((cell) => [cell.day, cell.status]));
    expect([statuses[9], statuses[10], statuses[12], statuses[13]]).toEqual([
      "outside",
      "ok",
      "ok",
      "outside",
    ]);
    expect(cells.find((cell) => cell.day === 9)?.projected).toBeUndefined();
    expect(cells.find((cell) => cell.day === 11)?.projected).toBe(days[1]);
  });
  test("each projected day keeps its status and data", async () => {
    const days = [day("2027-03-01", -5), day("2027-03-02", 20), day("2027-03-03", 200)];
    const cells = monthGrid("2027-03", days, "100")
      .flat()
      .filter((cell) => cell?.projected);
    expect(cells.map((cell) => cell?.status)).toEqual(["short", "tight", "ok"]);
  });
});

test.describe("moving between months on the phone", () => {
  test("only months with projected days, in order, starting with the plan's first", async () => {
    // 90 days from late in a month reach into four months.
    const days = run("2027-01-25", Array(90).fill(10));
    expect(calendarMonths(days)).toEqual(["2027-01", "2027-02", "2027-03", "2027-04"]);
  });
  test("a plan inside one month has one month", async () => {
    expect(calendarMonths(run("2027-03-02", [1, 2, 3]))).toEqual(["2027-03"]);
  });
  test("no days, no months", async () => {
    expect(calendarMonths([])).toEqual([]);
  });
  test("month names", async () => {
    expect(monthTitle("2027-03")).toBe("March 2027");
    expect(monthTitle("2026-12")).toBe("December 2026");
  });
});

test.describe("the month summary on the phone", () => {
  for (const [closings, cushion, summary] of [
    [
      [-1, -2, -3, -4, 10, 20, 30, 500],
      100,
      "In the month shown: below zero Mar 1–4 · lowest −$4 on Mar 4 · 3 under your cushion",
    ],
    [[-1, 500], 100, "In the month shown: below zero Mar 1 · lowest −$1 on Mar 1"],
    [
      [50, 500],
      100,
      "In the month shown: no days below zero · lowest $50 on Mar 1 · 1 under your cushion",
    ],
    [[0, 50, 500], 0, "In the month shown: no days below zero · lowest $0 on Mar 1"],
    [[100, 500], 100, "In the month shown: no days below zero · lowest $100 on Mar 1"],
    // More than one run below zero: the days are counted.
    [
      [-10, 5, -600, -610, -20, 5],
      0,
      "In the month shown: below zero on 4 days · lowest −$610 on Mar 4",
    ],
    [[-5, 5, -5], 0, "In the month shown: below zero on 2 days · lowest −$5 on Mar 1"], // The first of equal lows.
    [[90, -1234.6], 0, "In the month shown: below zero Mar 2 · lowest −$1,234.60 on Mar 2"],
    [[-0.4, 5], 0, "In the month shown: below zero Mar 1 · lowest −$0.40 on Mar 1"],
  ] as const)
    test(`${closings.join(", ")} with a ${cushion} cushion: ${summary}`, async () => {
      expect(monthSummary("2027-03", run("2027-03-01", [...closings]), cushion)).toBe(summary);
    });
  test("only counts the month shown", async () => {
    const days = [...run("2027-02-27", [-1, -1]), ...run("2027-03-01", [-1, 50])];
    expect(monthSummary("2027-02", days, 0)).toBe(
      "In the month shown: below zero Feb 27–28 · lowest −$1 on Feb 27",
    );
    expect(monthSummary("2027-03", days, 100)).toBe(
      "In the month shown: below zero Mar 1 · lowest −$1 on Mar 1 · 1 under your cushion",
    );
  });
  test("a month without projected days has no summary", async () => {
    expect(monthSummary("2027-04", run("2027-03-01", [1]), 0)).toBe("");
  });
});

test.describe("today on the phone", () => {
  const days = run("2027-03-10", [50, -5, 50]);
  const find = (today: string, date: string) =>
    monthGrid("2027-03", days, 0, today)
      .flat()
      .find((cell) => cell?.date === date)!;

  test("today inside the projection is marked and said first", async () => {
    expect(find("2027-03-11", "2027-03-11").today).toBe(true);
    expect(dayLabel(find("2027-03-11", "2027-03-11"))).toBe(
      "Today, Thursday, March 11: -$5, below zero, no payments",
    );
    expect(find("2027-03-11", "2027-03-10").today).toBeUndefined();
  });
  test("today before the projection starts is not marked", async () => {
    // Today comes from the phone, not from the plan's first day.
    const cell = find("2027-03-09", "2027-03-09");
    expect(cell.today).toBeUndefined();
    expect(dayLabel(cell)).toBe("Tuesday, March 9: not in this projection");
  });
  test("today in another month marks nothing", async () => {
    const marked = monthGrid("2027-03", days, 0, "2027-04-11")
      .flat()
      .filter((cell) => cell?.today);
    expect(marked).toEqual([]);
  });
  test("without today, nothing is marked", async () => {
    expect(
      monthGrid("2027-03", days)
        .flat()
        .filter((cell) => cell?.today),
    ).toEqual([]);
  });
});

test.describe("the amount in a phone day", () => {
  for (const [value, shown] of [
    ["212", "$212"],
    ["212.60", "$213"],
    ["-340", "−$340"],
    ["0", "$0"],
    ["-0.40", "$0"],
    ["999.40", "$999"],
    ["-999.60", "−$1k"],
    ["1234", "$1.2k"],
    ["-1250", "−$1.3k"],
    ["999999", "$1M"],
    ["1500000", "$1.5M"],
  ] as const)
    test(`${value} is ${shown}`, async () => {
      expect(cellAmount(value)).toBe(shown);
    });
});

/*
 * The room for a month amount at 12 points, in points, on phones from 360 to 411 wide (Sage's review of
 * step 7). An amount that would not fit is left out, never cut short with "…" or shrunk below 12 points.
 */
test.describe("a month cell leaves out an amount that would not fit", () => {
  const room = { 360: 32.6, 375: 34.7, 393: 37.3, 411: 39.9 };
  for (const [text, scale, shownFrom] of [
    ["$940", 1, 360],
    ["$1k", 1, 360],
    ["−$999", 1, 411],
    ["$940", 1.15, 375],
    ["−$1.6k", 1, null],
    ["−$10.5k", 1, null],
    ["$10.5k", 1.15, null],
    ["Moved", 1, 411],
    ["Moved", 1.15, null],
  ] as const)
    test(`${text} at ${scale}× text`, async () => {
      for (const [width, points] of Object.entries(room))
        expect(fitsInCell(text, points, scale), `${width} wide`).toBe(
          shownFrom !== null && Number(width) >= shownFrom,
        );
    });
  test("nothing shows before the cell is laid out", async () => {
    expect(fitsInCell("$1", 0, 1)).toBe(false);
  });
});

// A day number is 15 points bold times the text size, and shrinks to fit its cell down to 12 points, at
// every text size up to iOS's largest (3.571 times). A bold "28" is about 1.2 em: 14.4 points at 12, which
// fits the 32.6 points of a cell 360 wide.
test.describe("a month day number shrinks to 12 points, never below", () => {
  for (const scale of [0.85, 1, 1.15, 1.3, 2, 2.643, 3.143, 3.571])
    test(`at ${scale}× text`, async () => {
      const smallest = 15 * scale * numberShrink(scale);
      expect(smallest).toBeCloseTo(12, 9);
      expect(numberShrink(scale)).toBeLessThanOrEqual(1);
      expect(1.2 * smallest).toBeLessThanOrEqual(32.6);
    });
  test("0.8 of 15 at the usual text size, as before", async () => {
    expect(numberShrink(1)).toBeCloseTo(0.8, 9);
  });
});

test.describe("what a screen reader says for a day on the phone", () => {
  const cell = (projected: ProjectedDay, cushion = 100) =>
    monthGrid(projected.date.slice(0, 7), [projected], cushion)
      .flat()
      .find((found) => found?.date === projected.date)!;

  test("a day under the cushion with two bills", async () => {
    expect(dayLabel(cell(day("2027-03-02", 212, ["bill", "bill"]), 300))).toBe(
      "Tuesday, March 2: $212, under your cushion, 2 bills",
    );
  });
  test("a day below zero with income and a bill", async () => {
    expect(dayLabel(cell(day("2027-03-04", -340, ["income", "bill"])))).toBe(
      "Thursday, March 4: -$340, below zero, 1 income, 1 bill",
    );
  });
  test("a quiet day that is fine", async () => {
    expect(dayLabel(cell(day("2027-03-07", 150.5)))).toBe(
      "Sunday, March 7: $151 ($150.50), OK, no payments",
    );
  });
  test("a day outside the projection", async () => {
    const outside = monthGrid("2027-03", [day("2027-03-07", 1)])
      .flat()
      .find((found) => found?.day === 1)!;
    expect(dayLabel(outside)).toBe("Monday, March 1: not in this projection");
  });
  for (const [kinds, said] of [
    [[], "no payments"],
    [["income"], "1 income"],
    [["income", "income", "bill"], "2 incomes, 1 bill"],
    [["bill", "bill", "bill"], "3 bills"],
  ] as const)
    test(`counts ${said}`, async () => {
      expect(itemCount(day("2027-03-01", 1, [...kinds]))).toBe(said);
    });
  test("weekday and date, also on a leap day", async () => {
    expect(longDate("2028-02-29")).toBe("Tuesday, February 29");
  });
});

test.describe("the week on the phone", () => {
  test("a week starts on the Sunday on or before a date", async () => {
    expect(weekOf("2027-03-07")).toBe("2027-03-07"); // A Sunday.
    expect(weekOf("2027-03-13")).toBe("2027-03-07"); // The Saturday after it.
    expect(weekOf("2027-01-01")).toBe("2026-12-27"); // Across a new year.
    expect(weekOf("2028-03-01")).toBe("2028-02-27"); // After a leap day.
  });
  test("only weeks with projected days, in order, starting with the plan's first", async () => {
    // March 10, 2027 is a Wednesday. Twelve days reach into the third week.
    expect(calendarWeeks(run("2027-03-10", Array(12).fill(10)))).toEqual([
      "2027-03-07",
      "2027-03-14",
      "2027-03-21",
    ]);
    expect(calendarWeeks([])).toEqual([]);
  });
  test("seven rows, with days the plan does not cover left without data", async () => {
    const days = run("2027-03-10", [50, -5, 50]);
    const rows = weekGrid("2027-03-07", days, 0, "2027-03-11");
    expect(rows.map((row) => row.date)).toEqual([
      "2027-03-07",
      "2027-03-08",
      "2027-03-09",
      "2027-03-10",
      "2027-03-11",
      "2027-03-12",
      "2027-03-13",
    ]);
    expect(rows.map((row) => row.status)).toEqual([
      "outside",
      "outside",
      "outside",
      "ok",
      "short",
      "ok",
      "outside",
    ]);
    expect(rows[0].projected).toBeUndefined();
    expect(rows[4]).toMatchObject({ projected: days[1], today: true });
    expect(rows.filter((row) => row.today)).toHaveLength(1);
  });
  test("a week across two months", async () => {
    const rows = weekGrid("2026-12-27", []);
    expect(rows.map((row) => row.day)).toEqual([27, 28, 29, 30, 31, 1, 2]);
  });
  test("titles, row dates and amounts", async () => {
    expect(weekTitle("2027-03-07")).toBe("Week of Mar 7");
    expect(rowDate("2027-03-07")).toBe("Sun, Mar 7");
    expect(rowDate("2028-02-29")).toBe("Tue, Feb 29");
    expect(eventAmount("-700.00")).toBe("−$700");
    expect(eventAmount("900.00")).toBe("$900");
    expect(eventAmount("-12.5")).toBe("−$12.50");
  });
  for (const [start, closings, cushion, summary] of [
    [
      "2027-03-07",
      [50, 500],
      100,
      "In the week shown: no days below zero · lowest $50 on Mar 7 · 1 under your cushion · no payments",
    ],
    [
      "2027-03-07",
      [-1, -2, 5],
      0,
      "In the week shown: below zero Mar 7–8 · lowest −$2 on Mar 8 · no payments",
    ],
    // One run below zero into the next month names both months.
    [
      "2027-03-28",
      [5, 5, -5, -6, -7, -8, 9],
      0,
      "In the week shown: below zero Mar 30–Apr 2 · lowest −$8 on Apr 2 · no payments",
    ],
    [
      "2027-03-07",
      [-5, 5, -5],
      0,
      "In the week shown: below zero on 2 days · lowest −$5 on Mar 7 · no payments",
    ],
  ] as const)
    test(`week summary: ${summary}`, async () => {
      expect(weekSummary(start, run(start, [...closings]), cushion)).toBe(summary);
    });
  test("the summary counts what is due in the days the plan covers", async () => {
    const days = [
      day("2027-03-10", 40, ["bill", "bill"]),
      day("2027-03-11", 90, ["income"]),
      day("2027-03-14", -10, ["bill"]), // The next week.
    ];
    expect(weekSummary("2027-03-07", days, 0)).toBe(
      "In the week shown: no days below zero · lowest $40 on Mar 10 · 1 income, 2 bills",
    );
    expect(weekSummary("2027-02-28", days, 0)).toBe("");
  });
  test("a row also names each bill and pay for a screen reader", async () => {
    const days = [day("2027-03-10", -340, ["income", "bill"])];
    const [row] = weekGrid("2027-03-07", days, 0, "2027-03-10").filter((cell) => cell.projected);
    expect(weekRowLabel(row, short)).toBe(
      "Wed, Mar 10, Today: −$340. income 0 $10, bill 1 −$10. Below zero, 1 income, 1 bill",
    );
    const quiet = weekGrid("2027-03-07", [day("2027-03-08", 5)]).find((cell) => cell.projected)!;
    expect(weekRowLabel(quiet, short)).toBe("Mon, Mar 8: $5. OK, no payments");
    expect(weekRowLabel(weekGrid("2027-03-07", [])[0], short)).toBe(
      "Sunday, March 7: not in this projection",
    );
  });
  test("a bill marked paid says so in the row's name, as in the list", async () => {
    const plain = day("2027-03-10", 90, ["bill", "bill"]);
    const shown = {
      ...plain,
      events: [
        { ...plain.events[0], paid_early: true, source_date: "2027-03-18" },
        { ...plain.events[1], paid_early: true },
      ],
    };
    const [row] = weekGrid("2027-03-07", [shown]).filter((cell) => cell.projected);
    expect(weekRowLabel(row, short)).toBe(
      "Wed, Mar 10: $90. bill 0 −$10, Paid early (due Mar 18), bill 1 −$10, Paid. OK, 2 bills",
    );
  });
});

test.describe("where the phone's calendar opens", () => {
  // December 31, 2026 is a Thursday: one day in December and three in its week.
  for (const [start, length, month, week] of [
    ["2026-12-31", 90, "2027-01", "2027-01-03"],
    ["2026-12-25", 90, "2026-12", "2026-12-27"],
    ["2026-12-26", 90, "2027-01", "2026-12-27"],
    ["2026-12-16", 90, "2026-12", "2026-12-13"],
    ["2026-11-01", 90, "2026-11", "2026-11-01"],
    ["2026-12-31", 1, "2026-12", "2026-12-27"],
    ["2026-12-31", 3, "2027-01", "2026-12-27"],
  ] as const)
    test(`${length} days from ${start} open on ${month} and the week of ${week}`, async () => {
      const days = run(start, Array(length).fill(100));
      expect(openingMonth(days)).toBe(month);
      expect(openingWeek(days)).toBe(week);
    });
  // A period with a day below zero, or under the cushion, is never skipped.
  for (const [name, start, closings, cushion, month, week] of [
    [
      "below zero on Dec 28",
      "2026-12-26",
      [1000, 1000, -200, -200, -200, -200, 1000, 1000],
      0,
      "2026-12",
      "2026-12-27",
    ],
    [
      "below zero on the first day",
      "2026-12-31",
      [-200, ...Array(9).fill(1000)],
      0,
      "2026-12",
      "2026-12-27",
    ],
    [
      "below zero on Jan 1",
      "2026-12-31",
      [1000, -200, ...Array(8).fill(1000)],
      0,
      "2027-01",
      "2026-12-27",
    ],
    ["under the cushion", "2026-12-31", Array(10).fill(1000), 1500, "2026-12", "2026-12-27"],
    ["fine without a cushion", "2026-12-31", Array(10).fill(1000), 0, "2027-01", "2027-01-03"],
    ["fewer days next month", "2026-12-30", [1000, 1000, 1000], 0, "2026-12", "2026-12-27"],
    ["as few days next week", "2027-01-02", [1000, 1000], 0, "2027-01", "2026-12-27"],
  ] as const)
    test(`${name} opens on ${month} and the week of ${week}`, async () => {
      const days = run(start, [...closings]);
      expect(openingMonth(days, cushion)).toBe(month);
      expect(openingWeek(days, cushion)).toBe(week);
    });
  test("no days open nowhere", async () => {
    expect(openingMonth([])).toBe("");
    expect(openingWeek([])).toBe("");
  });
  test("a summary names the week or month it covers", async () => {
    const days = run("2026-12-31", [1015, 1015, 1015, 1015, -335, -335]);
    expect(weekSummary("2026-12-27", days)).toBe(
      "In the week shown: no days below zero · lowest $1,015 on Dec 31 · no payments",
    );
    expect(monthSummary("2027-01", days)).toBe(
      "In the month shown: below zero Jan 4–5 · lowest −$335 on Jan 4",
    );
  });
});
