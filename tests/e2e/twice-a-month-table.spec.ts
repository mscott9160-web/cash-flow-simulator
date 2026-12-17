import { expect, test } from "@playwright/test";
import * as phoneApp from "../../mobile/twiceAMonth";
import * as web from "../../src/twiceAMonth";

const BOTH = "Choose both days.";
const DIFFERENT = "Choose two different days.";
const APART = "Choose days that are further apart. In February, these would fall on the same day.";

const problems: [first: number | null, second: number | null, problem: string | null][] = [
  [null, null, BOTH],
  [5, null, BOTH],
  [null, 20, BOTH],
  [5, 5, DIFFERENT],
  [31, 31, DIFFERENT],
  [28, 31, APART],
  [31, 30, APART],
  [28, 29, APART],
  [27, 31, null],
  [31, 27, null],
  [5, 20, null],
  [1, 2, null],
];
const names: [recurrence: Parameters<typeof web.repeats>[0], name: string, needsDays: boolean][] = [
  [{ kind: "ONCE" }, "Once", false],
  [{ kind: "WEEKLY" }, "Weekly", false],
  [{ kind: "BIWEEKLY" }, "Every 2 weeks", false],
  [{ kind: "MONTHLY", day_of_month: null }, "Monthly", false],
  [{ kind: "SEMI_MONTHLY" }, "Twice a month", true],
  [{ kind: "SEMI_MONTHLY", day_of_month: null, second_day_of_month: null }, "Twice a month", true],
  [{ kind: "SEMI_MONTHLY", day_of_month: 5, second_day_of_month: null }, "Twice a month", true],
  [
    { kind: "SEMI_MONTHLY", day_of_month: 5, second_day_of_month: 31 },
    "Twice a month, 5th and last day",
    false,
  ],
  [
    { kind: "SEMI_MONTHLY", day_of_month: 22, second_day_of_month: 3 },
    "Twice a month, 3rd and 22nd",
    false,
  ],
];

for (const [copy, app] of Object.entries({ web, phoneApp })) {
  test(`${copy} twice a month, which days can be saved`, () => {
    for (const [first, second, problem] of problems)
      expect(app.daysProblem(first, second), `${first} and ${second}`).toBe(problem);
  });
  test(`${copy} twice a month, days to save`, () => {
    const none = { day_of_month: null, second_day_of_month: null };
    expect(app.daysToSave("SEMI_MONTHLY", 31, 5)).toEqual({
      day_of_month: 5,
      second_day_of_month: 31,
    });
    expect(app.daysToSave("SEMI_MONTHLY", null, 5)).toEqual(none);
    for (const kind of ["ONCE", "WEEKLY", "BIWEEKLY", "MONTHLY"])
      expect(app.daysToSave(kind, 5, 20), kind).toEqual(none);
  });
  test(`${copy} twice a month, names`, () => {
    for (const [recurrence, name, needsDays] of names) {
      expect(app.repeats(recurrence)).toBe(name);
      expect(app.needsDays(recurrence), name).toBe(needsDays);
    }
    expect(app.dayChoices).toHaveLength(31);
    expect(app.dayChoices.map(({ label }) => label).join(" ")).toBe(
      "1st 2nd 3rd 4th 5th 6th 7th 8th 9th 10th 11th 12th 13th 14th 15th 16th 17th 18th 19th 20th " +
        "21st 22nd 23rd 24th 25th 26th 27th 28th 29th 30th Last day of the month",
    );
    expect(app.dayChoices.at(-1)!.day).toBe(31);
  });
}
