import { expect, test } from "@playwright/test";
import { saveBalance, startPlan, undoNote } from "../../mobile/planChanges";

const fails = () => Promise.reject(new Error("No connection"));

test.describe("starting a plan on the phone", () => {
  const start = async (findPlan: () => Promise<number | null>, isSignedIn = true) => {
    let made = 0;
    const outcome = await startPlan({
      findPlan,
      isSignedIn: async () => isSignedIn,
      createPlan: async () => 10 + ++made,
    });
    return { ...outcome, made };
  };

  test("the first save already looks for a plan", async () => {
    expect(await start(async () => 7)).toEqual({ result: "found", id: 7, made: 0 });
  });
  test("without a plan, one is made", async () => {
    expect(await start(async () => null)).toEqual({ result: "made", id: 11, made: 1 });
  });
  test("nothing is made when the check fails", async () => {
    expect(await start(fails)).toEqual({ result: "cannotCheck", made: 0 });
  });
  test("nothing is made after signing out", async () => {
    expect(await start(async () => null, false)).toEqual({ result: "signedOut", made: 0 });
  });
  test("a failed save is passed on", async () => {
    const server = { findPlan: async () => null, isSignedIn: async () => true, createPlan: fails };
    await expect(startPlan(server)).rejects.toThrow("No connection");
  });
});

test.describe("saving a balance on the phone", () => {
  const save = async () => undefined;
  for (const [sent, kept, result] of [
    [true, true, "saved"],
    [false, false, "saved"],
    [true, false, "answerLost"],
    [true, undefined, "answerLost"],
    [false, undefined, "answerLost"],
  ] as const)
    test(`sent ${sent}, read back ${kept}`, async () => {
      expect(await saveBalance(sent, { save, read: async () => ({ day_complete: kept }) })).toBe(
        result,
      );
    });
  test("saved, but it could not be read back", async () => {
    expect(await saveBalance(true, { save, read: fails })).toBe("notRead");
  });
  test("a failed save is passed on", async () => {
    await expect(saveBalance(true, { save: fails, read: async () => ({}) })).rejects.toThrow();
  });
});

test.describe("undoing a move on the phone", () => {
  const rent = { item_id: 1, bill_name: "Rent", occurrence_date: "2026-12-28" };
  const active = [{ item_id: 1, enabled: true }];
  const event = { name: "Rent", source_date: "2026-12-28", kind: "bill" } as const;
  const note = (
    start: string,
    events: { name: string; source_date: string; kind: "income" | "bill" }[],
    bills = active,
  ) => undoNote(rent, { projection: [{ date: start, events }], bills }, (date) => date);
  const sentence =
    "Rent is back on 2026-12-28. Your balance already includes that day, so it is not counted again.";

  test("onto a balance date that is complete", () => expect(note("2026-12-28", [])).toBe(sentence));
  test("onto a day before the balance date", () => expect(note("2026-12-30", [])).toBe(sentence));
  test("onto a balance date that still counts it", () =>
    expect(note("2026-12-28", [event])).toBe(""));
  test("onto a later day", () => expect(note("2026-12-20", [])).toBe(""));
  test("a paused or deleted bill", () => {
    expect(note("2026-12-28", [], [{ item_id: 1, enabled: false }])).toBe("");
    expect(note("2026-12-28", [], [])).toBe("");
  });
  test("income with the same name is something else", () =>
    expect(note("2026-12-28", [{ ...event, kind: "income" }])).toBe(sentence));
  test("without a plan", () =>
    expect(undoNote(rent, { projection: [], bills: active }, String)).toBe(""));
});
