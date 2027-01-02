import { expect, test } from "@playwright/test";
import type { ProjectedDay } from "../../mobile/api";
import * as phone from "../../mobile/calendar";
import * as web from "../../src/calendar";

// The website and the phone must say the same about every day. Made-up days and amounts only.

const balances = [-0.01, 0, 0.01, -0.4, 0.4, 999.5, -999.5, 1234.56, -1234.56];
for (let value = -2000; value <= 2000; value += 37) balances.push(value);
const cushions = [0, 50, 100, "0.00", "50.00", "100.00"];
const short = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** Consecutive days from a start, one closing balance each, with some income and bills. */
function run(start: string, closings: number[]): ProjectedDay[] {
  const [year, month, date] = start.split("-").map(Number);
  return closings.map((closing, index) => {
    const at = new Date(Date.UTC(year, month - 1, date + index)).toISOString().slice(0, 10);
    const due = new Date(Date.UTC(year, month - 1, date + index + 5)).toISOString().slice(0, 10);
    const kinds = (["income", "bill", "bill"] as const).slice(0, index % 4);
    return {
      date: at,
      opening_balance: "0.00",
      closing_balance: closing.toFixed(2),
      // The second bill is marked paid: early on some days, on its due date on others.
      events: kinds.map((kind, slot) => ({
        name: kind,
        amount: kind === "bill" ? "-10.00" : "10.00",
        source_date: slot === 2 && index % 8 === 3 ? due : at,
        posted_date: at,
        kind,
        ...(slot === 2 ? { paid_early: true } : {}),
      })),
    };
  });
}

// 90 days over four months, with several runs below zero and days under the cushion.
const wavy = run(
  "2027-01-25",
  Array.from({ length: 90 }, (_, index) => Math.round(Math.sin(index / 4) * 700 + 100)),
);
const projections = {
  wavy,
  "one run": run("2027-03-01", [50, -10, -20, -30, 20, 300]),
  "leap February": run(
    "2028-02-01",
    Array.from({ length: 29 }, (_, i) => (i % 7) * 40 - 80),
  ),
  // November 1, 2026 is a Sunday and May 1, 2027 a Saturday.
  "starting on a Sunday": run(
    "2026-10-20",
    Array.from({ length: 30 }, (_, i) => 60 - i * 5),
  ),
  "starting on a Saturday": run(
    "2027-04-25",
    Array.from({ length: 40 }, (_, i) => i * 3 - 20),
  ),
  "equal lows": run("2027-06-01", [-5, 5, -5, 90]),
};

test("day status is the same for every balance and cushion", async () => {
  for (const cushion of cushions)
    for (const balance of balances)
      for (const value of [balance, balance.toFixed(2)])
        expect(phone.dayStatus(value, cushion), `${value} with ${cushion}`).toBe(
          web.dayStatus(value, cushion),
        );
});

test("the amount in a day is the same", async () => {
  for (const balance of [...balances, 999_999, -1_500_000, 2_500_000_000])
    for (const value of [balance, balance.toFixed(2)])
      expect(phone.cellAmount(value), String(value)).toBe(web.cellAmount(value));
});

test("the marks and words are the same", async () => {
  for (const status of ["short", "tight", "ok"] as const) {
    expect(phone.STATUS[status].mark).toBe(web.statusMarks[status]);
    expect(phone.STATUS[status].words).toBe(web.statusWords[status]);
  }
});

for (const [name, days] of Object.entries(projections))
  test(`${name}: months, grids, summaries and labels are the same`, async () => {
    const months = phone.calendarMonths(days);
    expect(months).toEqual(web.calendarMonths(days));
    for (const cushion of cushions)
      for (const month of months) {
        expect(phone.monthSummary(month, days, cushion), `${month} with ${cushion}`).toBe(
          web.monthSummary(days, month, cushion),
        );
        expect(phone.monthTitle(month)).toBe(web.monthName(month));
        const phoneGrid = phone.monthGrid(month, days, cushion);
        const webGrid = web.monthGrid(days, month, cushion);
        const shape = (cell: { date: string; day: number; status: string } | null) =>
          cell && { date: cell.date, day: cell.day, status: cell.status };
        expect(phoneGrid.map((week) => week.map(shape))).toEqual(
          webGrid.map((week) => week.map(shape)),
        );
        // A label for every projected day, on an ordinary day and when it is today.
        for (const day of days.filter((found) => found.date.startsWith(month))) {
          for (const today of ["", day.date]) {
            const cell = phone
              .monthGrid(month, days, cushion, today)
              .flat()
              .find((found) => found?.date === day.date)!;
            expect(phone.dayLabel(cell), `${day.date}, today ${today}`).toBe(
              web.dayLabel(day, cushion, today),
            );
          }
        }
      }
  });

test("a month without projected days has no summary on either", async () => {
  expect(phone.monthSummary("2027-09", wavy, 0)).toBe("");
  expect(web.monthSummary(wavy, "2027-09", 0)).toBe("");
});

for (const [name, days] of Object.entries(projections))
  test(`${name}: weeks, rows, summaries and labels are the same`, async () => {
    const weeks = phone.calendarWeeks(days);
    expect(weeks).toEqual(web.calendarWeeks(days));
    // Every week starts on a Sunday and follows the one before it.
    for (const [index, week] of weeks.entries()) {
      expect(new Date(`${week}T12:00:00Z`).getUTCDay(), week).toBe(0);
      if (index) expect(phone.weekOf(week), week).toBe(week);
    }
    for (const day of days) expect(phone.weekOf(day.date)).toBe(web.weekOf(day.date));
    for (const cushion of cushions)
      for (const week of weeks) {
        expect(phone.weekTitle(week)).toBe(web.weekTitle(week));
        expect(phone.weekSummary(week, days, cushion), `${week} with ${cushion}`).toBe(
          web.weekSummary(days, week, cushion),
        );
        const shape = (cell: { date: string; day: number; status: string }) => ({
          date: cell.date,
          day: cell.day,
          status: cell.status,
        });
        expect(phone.weekGrid(week, days, cushion).map(shape)).toEqual(
          web.weekGrid(days, week, cushion).map(shape),
        );
        for (const day of web.weekGrid(days, week, cushion)) {
          expect(phone.rowDate(day.date)).toBe(web.rowDate(day.date));
          if (!day.projected) continue;
          for (const today of ["", day.date]) {
            const cell = phone
              .weekGrid(week, days, cushion, today)
              .find((found) => found.date === day.date)!;
            expect(phone.weekRowLabel(cell, short), `${day.date}, today ${today}`).toBe(
              web.weekRowLabel(day.projected, cushion, today, short),
            );
          }
        }
      }
  });

test("a bill marked paid early is named the same in a week row", async () => {
  const [day] = run("2027-03-08", [40, 40, 40, -20]).slice(3); // Thursday, three items.
  const [early, onTime] = [{ source_date: "2027-03-16" }, { source_date: "2027-03-11" }].map(
    (change) => ({
      ...day,
      events: day.events.map((event, slot) =>
        slot === 2 ? { ...event, paid_early: true, ...change } : { ...event, paid_early: false },
      ),
    }),
  );
  for (const [shown, tag] of [
    [early, "Paid early (due Mar 16)"],
    [onTime, "Paid"],
  ] as const) {
    const cell = phone.weekGrid("2027-03-07", [shown], 0).find((found) => found.projected)!;
    const label = `Thu, Mar 11: −$20. income $10, bill −$10, bill −$10, ${tag}. Below zero, 1 income, 2 bills`;
    expect(phone.weekRowLabel(cell, short)).toBe(label);
    expect(web.weekRowLabel(shown, 0, "", short)).toBe(label);
  }
});

test("a payment moved by the weekend rule is named the same in a week row and a month day", async () => {
  // Rent is due Saturday, March 6, and is paid on Monday, March 8. Pay is not moved.
  const day: ProjectedDay = {
    date: "2027-03-08",
    opening_balance: "0.00",
    closing_balance: "-60.00",
    events: [
      {
        name: "Pay",
        amount: "100.00",
        source_date: "2027-03-08",
        posted_date: "2027-03-08",
        kind: "income",
      },
      {
        name: "Rent",
        amount: "-160.00",
        source_date: "2027-03-06",
        posted_date: "2027-03-08",
        kind: "bill",
      },
    ],
  };
  const isMoved = (event: { name: string }) => event.name === "Rent";
  const cell = phone.weekGrid("2027-03-07", [day], 0).find((found) => found.projected)!;
  const label =
    "Mon, Mar 8: −$60. Pay $100, Rent −$160, Moved from Mar 6. Below zero, 1 income, 1 bill";
  expect(phone.weekRowLabel(cell, short, isMoved)).toBe(label);
  expect(web.weekRowLabel(day, 0, "", short, isMoved)).toBe(label);
  // Without the rule's answer, nothing is said about a move, as before.
  expect(web.weekRowLabel(day, 0, "", short)).toBe(phone.weekRowLabel(cell, short));
  expect(web.weekRowLabel(day, 0, "", short)).not.toContain("Moved");
  // A month day only shows "Moved", so its name says which payment and from when.
  expect(phone.movedSuffix(cell, short, isMoved)).toBe(". Rent, Moved from Mar 6");
  // "Moved" straight after the amount, as the cell shows it.
  const month = phone
    .monthGrid("2027-03", [day], 0)
    .flat()
    .find((found) => found?.projected)!;
  const name = "Monday, March 8: -$60, Moved, below zero, 1 income, 1 bill. Rent, Moved from Mar 6";
  expect(phone.monthDayLabel(month, short, isMoved)).toBe(name);
  expect(web.monthDayLabel(day, 0, "", short, isMoved)).toBe(name);
  expect(web.monthDayLabel(day, 0, "", short)).toBe(phone.monthDayLabel(month, short));
  expect(web.movedSuffix(day, short, isMoved)).toBe(". Rent, Moved from Mar 6");
  expect(web.movedSuffix(day, short)).toBe("");
  // Paid early wins, as in the list: it has its own tag.
  const paid = {
    ...day,
    events: day.events.map((event) => ({ ...event, paid_early: event.name === "Rent" })),
  };
  expect(web.movedSuffix(paid, short, isMoved)).toBe("");
  expect(web.eventTag(paid.events[1], short, isMoved)).toBe("Paid early (due Mar 6)");
  expect(phone.eventTag(paid.events[1], short, isMoved)).toBe("Paid early (due Mar 6)");
});

test("a bill or pay in a week row is the same", async () => {
  for (const balance of [...balances, 999_999, -1_500_000])
    for (const value of [balance, balance.toFixed(2)])
      expect(phone.eventAmount(value), String(value)).toBe(web.eventAmount(value));
});

test("a week without projected days has no summary on either", async () => {
  expect(phone.weekSummary("2027-09-05", wavy, 0)).toBe("");
  expect(web.weekSummary(wavy, "2027-09-05", 0)).toBe("");
});

test("both open on the same month and week, from every start in a month", async () => {
  // Starts from December 1 to 31, 2026, as 90 days and as short plans, so every weekday and month end is met.
  for (let date = 1; date <= 31; date++)
    for (const length of [1, 3, 6, 7, 90]) {
      const days = run(`2026-12-${String(date).padStart(2, "0")}`, Array(length).fill(100));
      const name = `${days[0].date}, ${length} days`;
      expect(phone.openingMonth(days), name).toBe(web.openingMonth(days));
      expect(phone.openingWeek(days), name).toBe(web.openingWeek(days));
      // One day below zero, or under the cushion, at each place in the first ten days.
      for (let low = 0; low < Math.min(length, 10); low++) {
        const dipped = days.map((day, index) =>
          index === low ? { ...day, closing_balance: "-5.00" } : day,
        );
        for (const cushion of cushions) {
          const label = `${name}, below zero on day ${low + 1}, cushion ${cushion}`;
          expect(phone.openingMonth(dipped, cushion), label).toBe(
            web.openingMonth(dipped, cushion),
          );
          expect(phone.openingWeek(dipped, cushion), label).toBe(web.openingWeek(dipped, cushion));
          expect(phone.openingMonth(days, cushion), label).toBe(web.openingMonth(days, cushion));
          expect(phone.openingWeek(days, cushion), label).toBe(web.openingWeek(days, cushion));
        }
      }
    }
  for (const [name, days] of Object.entries(projections))
    for (const cushion of cushions) {
      expect(phone.openingMonth(days, cushion), name).toBe(web.openingMonth(days, cushion));
      expect(phone.openingWeek(days, cushion), name).toBe(web.openingWeek(days, cushion));
    }
  expect(phone.openingMonth([])).toBe(web.openingMonth([]));
  expect(phone.openingWeek([])).toBe(web.openingWeek([]));
});
