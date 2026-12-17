import { findLostSave } from "./answer";
import type { Bill, NewItem, SavedItem } from "./api";

/** The requests that saving needs. They are passed in so that a test can stand in for the server. */
export type ItemRequests = {
  getIncomes: (token: string, accountId: number) => Promise<SavedItem[]>;
  getBills: (token: string, accountId: number) => Promise<SavedItem[]>;
  addItem: (token: string, accountId: number, item: NewItem) => Promise<number>;
  updateIncome: (token: string, accountId: number, item: SavedItem) => Promise<void>;
  updateBill: (token: string, accountId: number, item: Bill) => Promise<void>;
};

const canMoveTheSame = (saved: SavedItem, item: NewItem) =>
  item.kind === "income" ||
  (saved.flexibility === item.flexibility &&
    (saved.window_start ?? null) === (item.windowStart ?? null) &&
    (saved.window_end ?? null) === (item.windowEnd ?? null));

/**
 * Adds an item. If an earlier try failed, the server may have saved it anyway, so this looks for it first.
 * An item that was saved and then corrected is changed, not added again.
 * `knownIds` are the items the person can already see. Nothing is sent when the look fails.
 */
export function saveOnce(server: ItemRequests) {
  const added: number[] = [];
  let tries: NewItem[] = [];
  return async function save(
    token: string,
    accountId: number,
    knownIds: number[],
    item: NewItem,
    onFound?: (item: NewItem) => void,
  ) {
    if (tries.length) {
      const saved =
        item.kind === "income"
          ? await server.getIncomes(token, accountId)
          : await server.getBills(token, accountId);
      const known = [...knownIds, ...added];
      const found = tries.map((tried) => findLostSave(saved, known, tried)).find(Boolean);
      if (found) {
        const same = Boolean(findLostSave([found], [], item)) && canMoveTheSame(found, item);
        const sameName = found.name.trim() === item.name.trim();
        if (!same && sameName) {
          tries.push(item);
          const changed = {
            ...found,
            amount: item.amount,
            recurrence: item.recurrence,
            flexibility: item.flexibility,
            window_start: item.windowStart,
            window_end: item.windowEnd,
          };
          if (item.kind === "income") await server.updateIncome(token, accountId, changed);
          else await server.updateBill(token, accountId, changed as Bill);
        }
        added.push(found.item_id);
        tries = [];
        if (sameName) return;
        onFound?.(found); // The person has gone on to another item, so show that this one was saved.
      }
    }
    tries.push(item);
    added.push(await server.addItem(token, accountId, item));
    tries = [];
  };
}
