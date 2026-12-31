import { expect, test } from "@playwright/test";
import * as phoneApp from "../../mobile/paidEarly";
import * as web from "../../src/paidEarly";

// The website and the phone app keep their own copies. Both must give the same answers.
const copies = { web, phoneApp };
const short = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

for (const [copy, paid] of Object.entries(copies))
  test.describe(`paid early on the ${copy}`, () => {
    test("the form starts on today, inside the days that can be chosen", () => {
      for (const [today, due, expected] of [
        ["2026-12-20", "2026-12-28", "2026-12-20"], // Before the due date.
        ["2026-12-28", "2026-12-28", "2026-12-28"], // On it.
        ["2026-12-30", "2026-12-28", "2026-12-28"], // After it: the due date.
        ["2026-11-27", "2026-12-28", "2026-11-27"], // 31 days early.
        ["2026-11-20", "2026-12-28", "2026-11-27"], // Further away: the first day that can be.
        ["2027-02-10", "2027-03-01", "2027-02-10"], // Across the end of February.
      ] as const)
        expect(paid.startingPaidDate(today, due), `${today} for ${due}`).toBe(expected);
    });

    test("up to 31 days early, across months and years", () => {
      expect(paid.earliestPaidDate("2026-12-28")).toBe("2026-11-27");
      expect(paid.earliestPaidDate("2027-01-15")).toBe("2026-12-15");
      expect(paid.earliestPaidDate("2027-03-01")).toBe("2027-01-29");
      expect(paid.earliestPaidDate("2028-03-01")).toBe("2028-01-30"); // A leap year.
    });

    test("only a bill that is not marked yet has the button", () => {
      expect(paid.canMarkPaid({ kind: "bill" })).toBe(true);
      expect(paid.canMarkPaid({ kind: "bill", paid_early: false })).toBe(true);
      expect(paid.canMarkPaid({ kind: "bill", paid_early: true })).toBe(false);
      expect(paid.canMarkPaid({ kind: "income" })).toBe(false);
    });

    test("the words", () => {
      expect(paid.paidQuestion("Rent")).toBe("When did you pay Rent?");
      expect(paid.paidHelp("2026-12-28", short)).toBe(
        "Due Dec 28. You can pick up to 31 days early.",
      );
      expect(paid.paidNotice("Rent", "2026-12-28", "2026-12-20", short)).toBe(
        "Rent, due Dec 28, marked paid on Dec 20.",
      );
    });

    test("a marked payment is tagged in the projection", () => {
      const event = { source_date: "2026-12-28", posted_date: "2026-12-20" };
      expect(paid.paidTag({ ...event, paid_early: true }, short)).toBe("Paid early (due Dec 28)");
      expect(paid.paidTag({ ...event, posted_date: "2026-12-28", paid_early: true }, short)).toBe(
        "Paid",
      );
      // A move from a suggestion is not a payment.
      expect(paid.paidTag({ ...event, paid_early: false }, short)).toBe("");
      expect(paid.paidTag(event, short)).toBe("");
    });

    test("a mark is described apart from a move", () => {
      expect(paid.markWords({ occurrence_date: "2026-12-28", paid_early: true }, short)).toBe(
        "Paid early, was due Dec 28",
      );
      expect(paid.markWords({ occurrence_date: "2026-12-28", paid_early: false }, short)).toBe("");
      expect(paid.markWords({ occurrence_date: "2026-12-28" }, short)).toBe(""); // An older server.
    });

    test("a payment belongs to the bill with its id, even when two share a name", () => {
      const bills = [
        { item_id: 1, kind: "income", name: "Rent", enabled: true },
        { item_id: 2, kind: "bill", name: "Rent", enabled: false },
        { item_id: 3, kind: "bill", name: "Rent", enabled: true },
        { item_id: 4, kind: "bill", name: "Phone", enabled: true },
        { item_id: 5, kind: "bill", name: "Rent", enabled: true },
      ];
      expect(paid.billOf({ name: "Rent", item_id: 5 }, bills)?.item_id).toBe(5);
      expect(paid.billOf({ name: "Rent", item_id: 3 }, bills)?.item_id).toBe(3);
      // The id wins over the name, and an income is never the bill.
      expect(paid.billOf({ name: "Phone", item_id: 5 }, bills)?.item_id).toBe(5);
      expect(paid.billOf({ name: "Rent", item_id: 1 }, bills)).toBeUndefined();
      expect(paid.billOf({ name: "Rent", item_id: 99 }, bills)).toBeUndefined(); // Deleted since.
    });

    test("without an id, as from an older server, it is the bill with that name", () => {
      const bills = [
        { item_id: 1, kind: "income", name: "Rent", enabled: true },
        { item_id: 2, kind: "bill", name: "Rent", enabled: false },
        { item_id: 3, kind: "bill", name: "Rent", enabled: true },
        { item_id: 4, kind: "bill", name: "Phone", enabled: true },
      ];
      expect(paid.billOf({ name: "Rent" }, bills)?.item_id).toBe(3); // Paused bills are not in the projection.
      expect(paid.billOf({ name: "Rent", item_id: null }, bills)?.item_id).toBe(3);
      expect(paid.billOf({ name: "Phone" }, bills)?.item_id).toBe(4);
      expect(paid.billOf({ name: "Gym" }, bills)).toBeUndefined();
      expect(paid.billOf({ name: "Rent" }, [bills[1]])?.item_id).toBe(2);
    });
  });
