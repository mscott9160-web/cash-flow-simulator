import { expect, test } from "@playwright/test";
import * as phoneApp from "../../mobile/quietDays";
import * as web from "../../src/quietDays";
import { addDays, plan, TODAY } from "./plans";

// The website and the phone app keep their own copies. Both must give the same answers.
const copies = { web, phoneApp };
type Day = { date: string; closing_balance: string; events: { name: string }[] };

/** Made-up days from December 16: a payment on each listed date, nothing on the others. */
function days(balance: number, payments: [date: string, amount: number][], length = 90): Day[] {
  return plan(TODAY, balance, payments)
    .slice(0, length)
    .map((day) => ({
      ...day,
      events: payments.filter(([date]) => date === day.date).map(() => ({ name: "Bill" })),
    }));
}

/** The list as rows: a date for a day on its own, "first..last (count) balance" for a quiet run. */
const rows = (entries: web.ListEntry<Day>[]) =>
  entries.map((entry) =>
    entry.kind === "day"
      ? entry.day.date.slice(5)
      : `${entry.days[0].date.slice(5)}..${entry.days.at(-1)!.date.slice(5)} (${entry.days.length}) ${entry.balance}`,
  );
const short = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const long = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

for (const [copy, quiet] of Object.entries(copies))
  test.describe(`quiet days on the ${copy}`, () => {
    test("a run of days with no payments becomes one row, with the balance they all have", () => {
      const all = days(1000, [
        ["2026-12-18", -60],
        ["2026-12-23", 100],
      ]);
      // Today (Dec 16) stays. Dec 17 is a single quiet day, so it stays a day.
      expect(rows(quiet.listEntries(all.slice(0, 10), all, TODAY, 0))).toEqual([
        "12-16",
        "12-17",
        "12-18",
        "12-19..12-22 (4) 940.00",
        "12-23",
        "12-24..12-25 (2) 1040.00",
      ]);
      // Every day in a group really has the balance the group shows.
      const entries = quiet.listEntries(all, all, TODAY, 0);
      expect(entries.length).toBeLessThan(10);
      for (const entry of entries)
        if (entry.kind === "quiet")
          for (const day of entry.days) expect(day.closing_balance).toBe(entry.balance);
    });

    test("days below zero and under the cushion are never put in a group", () => {
      // Under the $100 cushion until Dec 18, below zero until Dec 23, under the cushion until Dec 28.
      const all = days(50, [
        ["2026-12-18", -100],
        ["2026-12-23", 120],
        ["2026-12-28", 100],
      ]);
      const shown = all.slice(0, 16);
      expect(rows(quiet.listEntries(shown, all, TODAY, "100"))).toEqual([
        "12-16",
        "12-17",
        "12-18",
        "12-19",
        "12-20",
        "12-21",
        "12-22",
        "12-23",
        "12-24",
        "12-25",
        "12-26",
        "12-27",
        "12-28",
        "12-29..12-31 (3) 170.00",
      ]);
      // With no cushion, the days below zero still stay. Dec 24 to 27 are then fine and grouped.
      expect(rows(quiet.listEntries(shown, all, TODAY, "0"))).toEqual([
        "12-16",
        "12-17",
        "12-18",
        "12-19",
        "12-20",
        "12-21",
        "12-22",
        "12-23",
        "12-24..12-27 (4) 70.00",
        "12-28",
        "12-29..12-31 (3) 170.00",
      ]);
    });

    test("the lowest day and today stay on their own, even with no payment", () => {
      // The balance is from Dec 16 and today is Dec 20. With no payment at all, every day is $500.
      // The lowest day is the first at the lowest balance: Dec 16 in the plan, Dec 20 from today on.
      const flat = days(500, [], 10);
      expect(rows(quiet.listEntries(flat, flat, "2026-12-20", 0))).toEqual([
        "12-16",
        "12-17..12-19 (3) 500.00",
        "12-20",
        "12-21..12-25 (5) 500.00",
      ]);
      // A lowest day with no payment of its own stays too.
      const dip = days(500, [["2026-12-18", -200]], 10).map((day) =>
        day.date === "2026-12-18" ? { ...day, events: [] } : day,
      );
      expect(rows(quiet.listEntries(dip, dip, TODAY, 0))).toEqual([
        "12-16",
        "12-17",
        "12-18",
        "12-19..12-25 (7) 300.00",
      ]);
    });

    test("days that are not one after another, or have another balance, are not grouped together", () => {
      const all = days(500, [], 10);
      // The phone's first rows can skip days.
      const gap = [all[1], all[2], all[4], all[5]];
      expect(rows(quiet.listEntries(gap, all, TODAY, 0))).toEqual([
        "12-17..12-18 (2) 500.00",
        "12-20..12-21 (2) 500.00",
      ]);
      // The server never sends this, but a new balance with no payment would start a new group.
      const odd = all.map((day, index) =>
        index >= 6 ? { ...day, closing_balance: "499.00" } : day,
      );
      expect(rows(quiet.listEntries(odd, odd, TODAY, 0))).toEqual([
        "12-16",
        "12-17..12-21 (5) 500.00",
        "12-22", // The lowest day, $499.
        "12-23..12-25 (3) 499.00",
      ]);
    });

    test("the row's words and what a screen reader says", () => {
      const all = days(859, [], 12).map((day, index) => ({
        ...day,
        date: addDays("2026-12-29", index),
      }));
      // Dec 29 is the lowest day, the first at $859.
      const group = quiet
        .listEntries(all.slice(0, 6), all, "2026-12-01", 0)
        .find((entry) => entry.kind === "quiet");
      if (group?.kind !== "quiet") throw new Error("No quiet run was found.");
      expect(quiet.quietDates(group, short)).toBe("Dec\u00a030 to Jan\u00a03");
      expect(quiet.quietWords(group)).toBe("No payments for 5 days");
      expect(quiet.quietLabel(group, long, (balance) => `$${Number(balance)}`)).toBe(
        "Wednesday, December 30 to Sunday, January 3: No payments for 5 days. Balance $859",
      );
    });
  });
