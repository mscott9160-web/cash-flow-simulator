import { expect, test } from "@playwright/test";
import * as phoneApp from "../../mobile/suggestion";
import * as web from "../../src/suggestion";
import { plan, TODAY } from "./plans";

type Bill = Parameters<typeof web.suggestionState>[3][number];
type Move = Parameters<typeof web.suggestionState>[4]["moves"][number];
type Row = [
  about: string,
  days: ReturnType<typeof plan>,
  incomes: number,
  bills: Bill[],
  moves: Move[],
  state: web.SuggestionState,
  belowZero?: string,
];
const bill = (flexibility: string, enabled = true): Bill => ({ flexibility, enabled });
const movable = bill("FLEXIBLE");
const move = (original_date: string, new_date: string, after_negative_days: number): Move => ({
  original_date,
  new_date,
  after_negative_days,
});
const DEC_18 = "2026-12-18";
const DEC_22 = "2026-12-22";
const DEC_28 = "2026-12-28";
const DEC_31 = "2026-12-31";
const pay: [string, number] = [DEC_22, 900];
const latePay: [string, number] = ["2027-01-04", 900];
const insurance: [string, number] = [DEC_18, -400];
const shortfall = plan(TODAY, 300, [insurance, pay]);
const rentShort = plan(TODAY, 300, [[DEC_28, -700], latePay]);
const old = plan("2026-12-10", 300, [
  ["2026-12-11", -400],
  ["2026-12-14", 900],
]);

const rows: Row[] = [
  // The examples in the spec.
  ["one move fixes it", shortfall, 1, [movable], [move(DEC_18, DEC_22, 0)], "fixes", DEC_18],
  [
    "the first of two moves",
    plan(TODAY, 300, [["2026-12-17", -350], insurance, pay]),
    1,
    [movable, movable],
    [move(DEC_18, DEC_22, 5), move("2026-12-17", DEC_22, 0)],
    "more",
    "2026-12-17",
  ],
  ["one move helps", rentShort, 1, [movable], [move(DEC_28, DEC_31, 4)], "partial", DEC_28],
  [
    "no move helps",
    plan(TODAY, 300, [[DEC_31, -700], latePay]),
    1,
    [movable],
    [],
    "noHelp",
    DEC_31,
  ],
  ["the bill is fixed", rentShort, 1, [bill("FIXED")], [], "noneMovable", DEC_28],
  ["only income", plan(TODAY, 300, [pay]), 1, [], [], "clear"],
  // The order of the states.
  ["the plan is over", plan("2026-09-17", -5, []), 1, [movable], [], "ended", "2026-09-17"],
  ["no plan has loaded", [], 0, [], [], "ended"],
  ["today is the last day", plan("2026-09-18", 5, []), 0, [], [], "empty"],
  ["nothing saved", plan(TODAY, 300, []), 0, [], [], "empty"],
  ["nothing saved, overdrawn", plan(TODAY, -5, []), 0, [], [], "noneMovable", TODAY],
  ["only a paused bill", plan(TODAY, 5, []), 0, [bill("FIXED", false)], [], "clear"],
  ["old bill date", old, 1, [movable], [move("2026-12-11", DEC_18, 0)], "oldDates", "2026-12-11"],
  ["old new date", old, 1, [movable], [move(DEC_18, "2026-12-15", 0)], "oldDates", "2026-12-11"],
  ["moving to today", shortfall, 1, [movable], [move(DEC_18, TODAY, 0)], "fixes", DEC_18],
  ["a paused bill can move", rentShort, 1, [bill("FLEXIBLE", false)], [], "noneMovable", DEC_28],
  ["a window bill can move", rentShort, 1, [bill("WINDOW")], [], "noHelp", DEC_28],
  ["no answer means fixed", rentShort, 1, [{ enabled: true }], [], "noneMovable", DEC_28],
];

const details = {
  lastDay: "Mar 15",
  belowZero: "Dec 28",
  move: { bill: "Insurance", from: "Dec 18", to: "Dec 22" },
};
const MOVE = "Move Insurance from Dec 18 to Dec 22";
const HELPS = "This change helps, but some days would still be below $0.";
const words: Record<web.SuggestionState, [heading: string, text: string]> = {
  ended: [
    "Update your balance",
    "Your plan ended on Mar 15. Update your balance to see what is ahead.",
  ],
  empty: ["Nothing to check yet", "Add your income and bills to see what is ahead."],
  clear: ["No days below $0", "Your plan stays at or above $0 through Mar 15."],
  oldDates: [
    "Update your balance",
    "The change we found uses a date that has passed. Update your balance to see a new one.",
  ],
  fixes: [MOVE, "With this change, no days would be below $0."],
  more: [MOVE, `${HELPS} After you apply it, we will look for another.`],
  partial: [MOVE, `${HELPS} We did not find another date change that helps.`],
  noneMovable: [
    "Your plan goes below $0 on Dec 28",
    "None of your active bills are marked as able to move, so we have no date change to suggest.",
  ],
  noHelp: ["Your plan goes below $0 on Dec 28", "We did not find a bill date change that helps."],
};

for (const [copy, app] of Object.entries({ web, phoneApp })) {
  for (const [about, days, incomes, bills, moves, state, belowZero] of rows)
    test(`${copy} suggestion, ${about}`, () => {
      const before_negative_days = days.filter((day) => Number(day.closing_balance) < 0).length;
      const optimization = { before_negative_days, moves };
      expect(app.suggestionState(days, TODAY, Array(incomes).fill({}), bills, optimization)).toBe(
        state,
      );
      expect(app.firstDayBelowZero(days, TODAY)).toBe(belowZero);
    });
  test(`${copy} suggestion, the words for each state`, () => {
    for (const [state, [heading, text]] of Object.entries(words)) {
      const key = state as web.SuggestionState;
      expect(app.suggestionWords(key, details), state).toEqual({ heading, text });
      expect(app.showsMove(key), state).toBe(["fixes", "more", "partial"].includes(state));
    }
    expect(app.suggestionWords("clear", { ...details, cushion: "$100" }).text).toBe(
      "Your plan stays at or above $0 through Mar 15, but it goes below your $100 cushion. We only suggest changes for days below $0.",
    );
  });
  test(`${copy} suggestion, whether a bill can move`, () => {
    const window = { ...bill("WINDOW"), window_start: 15, window_end: 22, name: "Insurance" };
    // A bill that cannot move says nothing, so only those that can stand out in the list.
    expect(app.movability(bill("FIXED"))).toBe("");
    expect(app.movability({ enabled: true })).toBe("");
    expect(app.movability(movable)).toBe("Can move within the month");
    expect(app.movability(window)).toBe("Can move between the 15th and 22nd");
    expect(app.movableReason(window)).toBe(
      "You told us Insurance can be paid between the 15th and 22nd. If that is wrong, edit the bill.",
    );
    expect(app.movableReason({ ...movable, name: "Insurance" })).toBe(
      "You told us Insurance can be paid on any working day that month. If that is wrong, edit the bill.",
    );
  });
  test(`${copy} suggestion, earliest and latest day`, () => {
    for (const [earliest, latest, usable] of [
      ["15", "22", true],
      ["1", "31", true],
      ["5", "5", true],
      ["", "", false],
      ["0", "5", false],
      ["5", "32", false],
      ["22", "15", false],
      ["1.5", "5", false],
      ["soon", "5", false],
    ] as const)
      expect(app.windowProblem(earliest, latest), `${earliest} to ${latest}`).toBe(
        usable ? null : "Choose days from 1 to 31, with the earliest day first.",
      );
  });
}
