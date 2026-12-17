import { useRef } from "react";

import { findLostSave } from "./answer";
import {
  addItem,
  getBills,
  getIncomes,
  ServerError,
  updateBill,
  updateIncome,
  type Bill,
  type NewItem,
  type SavedItem,
} from "./api";

export const couldNotSave = (caught: unknown) =>
  caught instanceof ServerError
    ? caught.message
    : "Could not save. Check your connection and try again.";

const canMoveTheSame = (saved: SavedItem, item: NewItem) =>
  item.kind === "income" ||
  (saved.flexibility === item.flexibility &&
    (saved.window_start ?? null) === (item.windowStart ?? null) &&
    (saved.window_end ?? null) === (item.windowEnd ?? null));

/**
 * Adds an item. If an earlier try failed, the server may have saved it anyway, so this looks for it first.
 * An item that was saved and then corrected is changed, not added again.
 * `knownIds` are the items the person can already see.
 */
export function useSaveItem(token: string, knownIds: number[]) {
  const added = useRef<number[]>([]);
  const tries = useRef<NewItem[]>([]);
  return async function save(accountId: number, item: NewItem, onFound?: (item: NewItem) => void) {
    if (tries.current.length) {
      const saved: SavedItem[] =
        item.kind === "income"
          ? await getIncomes(token, accountId)
          : await getBills(token, accountId);
      const known = [...knownIds, ...added.current];
      const found = tries.current.map((tried) => findLostSave(saved, known, tried)).find(Boolean);
      if (found) {
        const same = Boolean(findLostSave([found], [], item)) && canMoveTheSame(found, item);
        const sameName = found.name.trim() === item.name.trim();
        if (!same && sameName) {
          tries.current.push(item);
          const changed = {
            ...found,
            amount: item.amount,
            recurrence: item.recurrence,
            flexibility: item.flexibility,
            window_start: item.windowStart,
            window_end: item.windowEnd,
          };
          if (item.kind === "income") await updateIncome(token, accountId, changed);
          else await updateBill(token, accountId, changed as Bill);
        }
        added.current.push(found.item_id);
        tries.current = [];
        if (sameName) return;
        onFound?.(found); // The person has gone on to another item, so show that this one was saved.
      }
    }
    tries.current.push(item);
    added.current.push(await addItem(token, accountId, item));
    tries.current = [];
  };
}
