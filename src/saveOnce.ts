import type { RefObject } from "react";
import { findLostSave } from "./answer";
import {
  addItem,
  getItems,
  ServerError,
  updateBill,
  updateIncome,
  type NewItem,
  type SavedItem,
} from "./api";

export const CANNOT_CHECK =
  "Could not check for a saved plan. Check your connection and try again.";

export function saveFailure(error: unknown) {
  return error instanceof ServerError && error.explained
    ? error.message
    : "Could not save. Check your connection and try again.";
}

/**
 * Saves a new item. `tries` holds what was sent without a clear answer, which the server may have saved anyway.
 * So the next press looks for it first. An item that was saved and then corrected is changed, not added again.
 * Nothing is sent when that check fails. `onFound` gets an earlier item when the person has gone on to another one.
 */
export async function saveNewItem(
  tries: RefObject<NewItem[]>,
  accountId: number,
  knownIds: number[],
  item: NewItem,
  onFound: (item: SavedItem) => void,
) {
  if (tries.current.length) {
    const lists = await Promise.all([getItems(accountId, "income"), getItems(accountId, "bill")]);
    const found = tries.current
      .map((tried) =>
        findLostSave(
          lists.flat().filter((saved) => saved.kind === tried.kind),
          knownIds,
          tried,
        ),
      )
      .find(Boolean);
    if (found && found.kind === item.kind && found.name.trim() === item.name.trim()) {
      const isSame = findLostSave([found], [], item) && found.flexibility === item.flexibility;
      if (!isSame || item.flexibility === "WINDOW") {
        tries.current.push(item);
        await change(accountId, found.item_id, item);
      }
      tries.current = [];
      return found.item_id;
    }
    tries.current = [];
    if (found) onFound(found);
  }
  tries.current.push(item);
  try {
    const id = await addItem(accountId, item);
    tries.current = [];
    return id;
  } catch (error) {
    // A refusal is a clear answer. A lost connection or a broken server is not.
    if (error instanceof ServerError && error.status < 500) tries.current = [];
    throw error;
  }
}

function change(accountId: number, itemId: number, item: NewItem) {
  const { name, amount, recurrence } = item;
  if (item.kind === "income")
    return updateIncome(accountId, itemId, name, amount, recurrence, true);
  return updateBill(
    accountId,
    itemId,
    name,
    amount,
    recurrence,
    item.flexibility ?? "FIXED",
    item.window_start,
    item.window_end,
    true,
  );
}
