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

    test("up to the day the payment is counted, when that is after its due date", () => {
      // A fixed bill due on Saturday is counted on Monday.
      const weekend = { source_date: "2026-12-19", posted_date: "2026-12-21" };
      expect(paid.latestPaidDate(weekend)).toBe("2026-12-21");
      expect(paid.latestPaidDate({ ...weekend, posted_date: "2026-12-19" })).toBe("2026-12-19");
      // A suggestion moved it earlier: the due date is still the last day.
      expect(paid.latestPaidDate({ ...weekend, posted_date: "2026-12-17" })).toBe("2026-12-19");
      expect(paid.startingPaidDate("2026-12-20", "2026-12-19", "2026-12-21")).toBe("2026-12-20");
      expect(paid.startingPaidDate("2026-12-23", "2026-12-19", "2026-12-21")).toBe("2026-12-21");
      expect(paid.paidHelp("2026-12-19", short, "2026-12-21")).toBe(
        "Due Dec 19, counted on Dec 21. You can pick up to 31 days early.",
      );
      expect(paid.paidHelp("2026-12-19", short, "2026-12-19")).toBe(
        "Due Dec 19. You can pick up to 31 days early.",
      );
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

    test("undoing a mark is said apart from undoing a move", () => {
      expect(paid.unmarkedNote("Rent", "2026-12-28", short, false)).toBe(
        "Rent is no longer marked paid early.",
      );
      expect(paid.unmarkedNote("Rent", "2026-12-28", short, true)).toBe(
        "Rent is no longer marked paid early. It was due Dec 28, which your balance already includes, so it is not counted again.",
      );
    });

    test("two bills with one name on a day have their own buttons and forms", () => {
      const rent = { name: "Rent", kind: "bill", item_id: 1, source_date: "2026-12-28" };
      const other = { ...rent, item_id: 2 };
      const pay = { name: "Pay", kind: "income", item_id: null, source_date: "2026-12-28" };
      expect(paid.markButtonName(rent, [rent, pay], "-$700")).toBe("I paid this early: Rent");
      expect(paid.markButtonName(rent, [rent, other, pay], "-$700")).toBe(
        "I paid this early: Rent, -$700",
      );
      // An income with the same name is not a twin.
      expect(paid.markButtonName(rent, [rent, { ...pay, name: "Rent" }], "-$700")).toBe(
        "I paid this early: Rent",
      );
      expect(paid.paymentKey(rent)).not.toBe(paid.paymentKey(other));
      expect(paid.paymentKey({ name: "Rent", source_date: "2026-12-28" })).toBe("Rent|2026-12-28");
    });

    test("the edit form warns about the marks that new dates can remove", () => {
      const marks = [
        { item_id: 1, occurrence_date: "2026-12-28", new_date: "2026-12-20", paid_early: true },
        { item_id: 1, occurrence_date: "2027-01-28", new_date: "2027-01-20", paid_early: true },
        { item_id: 1, occurrence_date: "2027-02-28", new_date: "2027-03-02", paid_early: false },
        { item_id: 2, occurrence_date: "2026-12-28", new_date: "2026-12-20", paid_early: true },
        { item_id: 1, occurrence_date: "2026-11-28", new_date: "2026-11-20", paid_early: true },
      ];
      expect(paid.marksOn(1, marks, "2026-12-16")).toBe(2); // Not the move, another bill, or the past.
      expect(paid.marksOn(3, marks, "2026-12-16")).toBe(0);
      expect(paid.marksWarning(0)).toBe("");
      expect(paid.marksWarning(1)).toBe(
        "This bill has 1 payment marked paid early. If the new dates no longer include that payment, the mark is removed — mark it again after saving if you need to.",
      );
      expect(paid.marksWarning(2)).toBe(
        "This bill has 2 payments marked paid early. If the new dates no longer include a payment, its mark is removed — mark it again after saving if you need to.",
      );
    });

    test("a mark is described apart from a move", () => {
      expect(paid.markWords({ occurrence_date: "2026-12-28", paid_early: true }, short)).toBe(
        "Paid early, was due Dec 28",
      );
      expect(paid.markWords({ occurrence_date: "2026-12-28", paid_early: false }, short)).toBe("");
      expect(paid.markWords({ occurrence_date: "2026-12-28" }, short)).toBe(""); // An older server.
    });

    test("only a payment on the balance date, before that day is complete, is asked about", () => {
      const balance = { date: "2026-12-16", amount: "$300", complete: false };
      expect(paid.asksInBalance("2026-12-16", balance)).toBe(true);
      expect(paid.asksInBalance("2026-12-15", balance)).toBe(false); // Already before the balance.
      expect(paid.asksInBalance("2026-12-17", balance)).toBe(false); // Counted on that day.
      expect(paid.asksInBalance("2026-12-16", { ...balance, complete: true })).toBe(false);
      expect(paid.asksInBalance("2026-12-16", null)).toBe(false); // The plan has not loaded.
      expect(paid.asksInBalance("", balance)).toBe(false);
      expect(paid.inBalanceQuestion("$300")).toBe(
        "Is this payment already in your balance of $300?",
      );
      expect(paid.inBalanceNote(true, "2026-12-16", short)).toBe(
        "It will not be taken off your balance again.",
      );
      expect(paid.inBalanceNote(false, "2026-12-16", short)).toBe(
        "It will be taken off your balance on Dec 16.",
      );
      expect(paid.paidNotice("Rent", "2026-12-28", "2026-12-16", short, true)).toBe(
        "Rent, due Dec 28, marked paid on Dec 16. It is already in your balance, so it is not taken off again.",
      );
      expect(
        paid.markWords(
          { occurrence_date: "2026-12-28", paid_early: true, in_balance: true },
          short,
        ),
      ).toBe("Paid early, was due Dec 28, already in your balance");
    });

    test("what the form sends, and when it must ask first", () => {
      const balance = { date: "2026-12-16", amount: "$300", complete: false };
      // Asked: the answer, or null until there is one.
      expect(paid.inBalanceToSend("2026-12-16", balance, null)).toBeNull();
      expect(paid.inBalanceToSend("2026-12-16", balance, true)).toBe(true);
      expect(paid.inBalanceToSend("2026-12-16", balance, false)).toBe(false);
      // Not asked: never in the balance, whatever was answered before.
      expect(paid.inBalanceToSend("2026-12-17", balance, true)).toBe(false);
      expect(paid.inBalanceToSend("2026-12-16", { ...balance, complete: true }, null)).toBe(false);
      expect(paid.inBalanceToSend("2026-12-16", null, true)).toBe(false);
      // A new date asks again; the same date keeps the answer.
      expect(paid.answerAfterDateChange("2026-12-16", "2026-12-17", true)).toBeNull();
      expect(paid.answerAfterDateChange("2026-12-16", "2026-12-16", false)).toBe(false);
      expect(paid.answerAfterDateChange("2026-12-17", "2026-12-16", null)).toBeNull();
      // Older servers get the body they know.
      expect(paid.paidEarlyBody("2026-12-18", "2026-12-16")).toEqual({
        due_date: "2026-12-18",
        paid_date: "2026-12-16",
      });
      expect(paid.paidEarlyBody("2026-12-18", "2026-12-16", false)).toEqual({
        due_date: "2026-12-18",
        paid_date: "2026-12-16",
      });
      expect(paid.paidEarlyBody("2026-12-18", "2026-12-16", true)).toEqual({
        due_date: "2026-12-18",
        paid_date: "2026-12-16",
        in_balance: true,
      });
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

    test("the business day is the one backend/core/business_days.py gives", () => {
      for (const [date, direction, expected, why] of [
        ["2026-12-26", 1, "2026-12-28", "a Saturday, to Monday"],
        ["2026-12-26", -1, "2026-12-24", "a Saturday back past Christmas Day"],
        ["2026-12-23", 1, "2026-12-23", "a business day stays"],
        ["2027-01-18", -1, "2027-01-15", "Martin Luther King Jr. Day"],
        ["2026-07-03", 1, "2026-07-06", "July 4 on a Saturday is observed on Friday the 3rd"],
        ["2027-07-05", 1, "2027-07-06", "July 4 on a Sunday is observed on Monday the 5th"],
        ["2026-11-26", 1, "2026-11-27", "Thanksgiving"],
        ["2027-05-31", 1, "2027-06-01", "Memorial Day"],
        ["2026-02-16", 1, "2026-02-17", "Washington's Birthday"],
        ["2026-09-07", -1, "2026-09-04", "Labor Day"],
        ["2026-10-12", 1, "2026-10-13", "Columbus Day"],
        ["2026-11-11", 1, "2026-11-12", "Veterans Day"],
        ["2026-06-19", -1, "2026-06-18", "Juneteenth"],
        ["2027-01-01", 1, "2027-01-04", "New Year's Day, a Friday, to Monday"],
        ["2028-03-11", 1, "2028-03-13", "a weekend in a leap year"],
        // New Year's Day on a Saturday is observed on Friday, December 31, the year before.
        [
          "2027-12-31",
          -1,
          "2027-12-30",
          "December 31, the next year's New Year's Day, back to Thursday",
        ],
        ["2027-12-31", 1, "2028-01-03", "December 31, the next year's New Year's Day, to Monday"],
        ["2028-01-01", -1, "2027-12-30", "a Saturday New Year's Day back past its observed Friday"],
        ["2028-01-01", 1, "2028-01-03", "a Saturday New Year's Day to Monday"],
        ["2027-12-30", 1, "2027-12-30", "the day before it is a business day"],
        ["2021-12-31", -1, "2021-12-30", "the same in 2021"],
        ["2022-01-01", -1, "2021-12-30", "the same in 2022"],
        ["2032-12-31", -1, "2032-12-30", "the same in 2032"],
        // New Year's Day on a Sunday is observed on Monday, January 2.
        ["2023-01-02", -1, "2022-12-30", "Monday, January 2, back into the year before"],
        ["2022-12-31", 1, "2023-01-03", "a Saturday, past the observed Monday"],
        [
          "2022-12-26",
          -1,
          "2022-12-23",
          "Christmas Day on a Sunday is observed on Monday the 26th",
        ],
      ] as const)
        expect(paid.shiftBusinessDay(date, direction), why).toBe(expected);
    });

    test("only the weekend and holiday rule counts as a moved date, as on the server", () => {
      // As backend/core/projection.py: pay comes the business day before, a fixed bill is paid the next one.
      const bills = [
        { item_id: 1, kind: "bill", name: "Rent", flexibility: "FIXED" },
        { item_id: 2, kind: "bill", name: "Card", flexibility: "FLEXIBLE" },
        { item_id: 3, kind: "bill", name: "Loan", flexibility: "WINDOW" },
      ];
      const rent = {
        name: "Rent",
        kind: "bill" as const,
        item_id: 1,
        source_date: "2026-12-26", // A Saturday.
        posted_date: "2026-12-28",
      };
      const pay = {
        name: "Paycheck",
        kind: "income" as const,
        item_id: null,
        source_date: "2027-01-18", // Martin Luther King Jr. Day.
        posted_date: "2027-01-15",
      };
      for (const [event, moved, why] of [
        [rent, true, "a fixed bill paid the next business day"],
        [{ ...rent, posted_date: rent.source_date }, false, "a bill on its own date"],
        [{ ...rent, paid_early: true, posted_date: "2026-12-20" }, false, "paid early"],
        [{ ...rent, paid_early: true }, false, "paid early, even on a later day"],
        [
          { ...rent, item_id: 2, name: "Card" },
          false,
          "a bill that can move, moved by a suggestion",
        ],
        [
          { ...rent, item_id: 3, name: "Loan" },
          false,
          "a bill with a window, moved by a suggestion",
        ],
        [{ ...rent, item_id: 99 }, false, "a bill no longer in the plan"],
        [{ ...rent, item_id: null }, true, "an older server without ids: the bill with that name"],
        [pay, true, "pay that comes the business day before"],
        [{ ...pay, posted_date: pay.source_date }, false, "pay on its own date"],
      ] as const)
        expect(paid.movedByRule(event, bills), why).toBe(moved);

      // The server leaves out a move from a suggestion for a bill that cannot move, so it is on the rule's day.
      // Any other later day is not claimed for the rule.
      const monday = { ...rent, source_date: "2026-12-21", posted_date: "2026-12-23" };
      expect(paid.movedByRule(monday, bills)).toBe(false);
      expect(paid.movedByRule({ ...rent, posted_date: "2026-12-29" }, bills)).toBe(false);
      expect(paid.movedByRule({ ...pay, posted_date: "2027-01-14" }, bills)).toBe(false);
      // December 31, 2027 is the observed New Year's Day: a fixed bill due then is paid on Monday, January 3.
      const newYear = { ...rent, source_date: "2027-12-31", posted_date: "2028-01-03" };
      expect(paid.movedByRule(newYear, bills)).toBe(true);
      expect(paid.movedByRule({ ...newYear, posted_date: "2027-12-31" }, bills)).toBe(false);
      // Pay due that day comes on Thursday, December 30.
      expect(
        paid.movedByRule({ ...pay, source_date: "2027-12-31", posted_date: "2027-12-30" }, bills),
      ).toBe(true);

      expect(paid.movedTag(rent, short)).toBe("Moved from Dec 26");
      expect(paid.movedNote(rent, short)).toBe(
        "Rent is due Dec 26, a weekend or holiday, so it is paid on the next business day.",
      );
      expect(paid.movedNote(pay, short)).toBe(
        "Paycheck is due Jan 18, a weekend or holiday, so it comes in on the business day before.",
      );
      expect(paid.MOVED_RULE).toBe(
        "Dates on a weekend or holiday move: a bill that cannot move is paid on the next business day, and money coming in arrives on the business day before.",
      );
    });
  });
