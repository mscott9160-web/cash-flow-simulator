import { expect, test } from "@playwright/test";
import type { NewItem, SavedItem } from "../../mobile/api";
import { saveOnce } from "../../mobile/saveOnce";

const rent: NewItem = {
  kind: "bill",
  name: "Rent",
  amount: "700",
  recurrence: { kind: "MONTHLY", anchor: "2026-12-28" },
  flexibility: "FIXED",
};
const LOST = "No connection";

/** A server in memory that can save an item and lose the reply, or not be reached at all. */
function standIn() {
  const saved: SavedItem[] = [];
  const asked: string[] = [];
  let next: ("none" | "lose the reply" | "fail")[] = [];
  async function answer<Result>(request: string, work: () => Result) {
    asked.push(request);
    const trouble = next.shift();
    if (trouble === "fail") throw new Error(LOST);
    const result = work();
    if (trouble === "lose the reply") throw new Error(LOST);
    return result;
  }
  const list = (kind: SavedItem["kind"]) =>
    answer("look", () => saved.filter((item) => item.kind === kind));
  const update = (_token: string, _accountId: number, item: SavedItem) =>
    answer("change", () => {
      saved[saved.findIndex(({ item_id }) => item_id === item.item_id)] = item;
    });
  const save = saveOnce({
    getIncomes: () => list("income"),
    getBills: () => list("bill"),
    addItem: (_token, _accountId, { windowStart, windowEnd, ...item }) =>
      answer("add", () => {
        const id = saved.length + 1;
        saved.push({
          ...item,
          id,
          item_id: id,
          variance_pct: "0",
          enabled: true,
          window_start: windowStart,
          window_end: windowEnd,
        });
        return id;
      }),
    updateIncome: update,
    updateBill: update,
  });
  return {
    asked,
    trouble: (...troubles: typeof next) => (next = troubles),
    save: (item: NewItem, knownIds: number[] = [], onFound?: (item: NewItem) => void) =>
      save("token", 1, knownIds, item, onFound),
    names: () => saved.map(({ name, amount }) => `${name} ${amount}`),
    saved,
  };
}

test.describe("saving on the phone", () => {
  test("a lost reply does not add the item twice", async () => {
    const server = standIn();
    server.trouble("lose the reply");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    await server.save(rent);
    expect(server.asked).toEqual(["add", "look"]);
    expect(server.names()).toEqual(["Rent 700"]);
  });

  test("an item that never arrived is added on the next try", async () => {
    const server = standIn();
    server.trouble("fail");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    await server.save(rent);
    expect(server.asked).toEqual(["add", "look", "add"]);
    expect(server.names()).toEqual(["Rent 700"]);
  });

  test("an item corrected after a lost reply is changed", async () => {
    const server = standIn();
    server.trouble("lose the reply");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    await server.save({ ...rent, amount: "710" });
    expect(server.asked).toEqual(["add", "look", "change"]);
    expect(server.names()).toEqual(["Rent 710"]);
  });

  test("a correction whose reply is lost is found again", async () => {
    const server = standIn();
    const corrected = { ...rent, amount: "710" };
    server.trouble("lose the reply");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    server.trouble("none", "lose the reply");
    await expect(server.save(corrected)).rejects.toThrow(LOST);
    await server.save(corrected);
    expect(server.asked).toEqual(["add", "look", "change", "look"]);
    expect(server.names()).toEqual(["Rent 710"]);
  });

  test("a new answer about moving the bill is kept", async () => {
    const server = standIn();
    server.trouble("lose the reply");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    await server.save({ ...rent, flexibility: "WINDOW", windowStart: 10, windowEnd: 20 });
    expect(server.saved).toHaveLength(1);
    expect(server.saved[0]).toMatchObject({
      flexibility: "WINDOW",
      window_start: 10,
      window_end: 20,
    });
  });

  test("a different item is added, and the earlier one is reported", async () => {
    const server = standIn();
    const found: string[] = [];
    server.trouble("lose the reply");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    await server.save({ ...rent, name: "Phone", amount: "50" }, [], ({ name }) => found.push(name));
    expect(found).toEqual(["Rent"]);
    expect(server.names()).toEqual(["Rent 700", "Phone 50"]);
  });

  test("two identical items on purpose are both saved", async () => {
    const server = standIn();
    await server.save(rent);
    server.trouble("lose the reply");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    expect(server.names()).toEqual(["Rent 700", "Rent 700"]);
    await server.save(rent); // The second one was saved, so this adds nothing.
    expect(server.names()).toEqual(["Rent 700", "Rent 700"]);
    await server.save(rent);
    expect(server.names()).toHaveLength(3);
  });

  test("an item the person can already see is not taken for the lost one", async () => {
    const server = standIn();
    server.trouble("lose the reply");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    await server.save(rent, [1]);
    expect(server.names()).toEqual(["Rent 700", "Rent 700"]);
  });

  test("nothing is sent when the check fails", async () => {
    const server = standIn();
    server.trouble("lose the reply", "fail");
    await expect(server.save(rent)).rejects.toThrow(LOST);
    await expect(server.save(rent)).rejects.toThrow(LOST);
    expect(server.asked).toEqual(["add", "look"]);
    await server.save(rent);
    expect(server.names()).toEqual(["Rent 700"]);
  });
});
