import { useState } from "react";

import {
  addItem,
  getBills,
  getIncomes,
  ServerError,
  updateBill,
  updateIncome,
  type NewItem,
} from "./api";
import { saveOnce } from "./saveOnce";

export const couldNotSave = (caught: unknown) =>
  caught instanceof ServerError
    ? caught.message
    : "Could not save. Check your connection and try again.";

/** Adds items without adding one twice. `knownIds` are the items the person can already see. */
export function useSaveItem(token: string, knownIds: number[]) {
  const [save] = useState(() =>
    saveOnce({ getIncomes, getBills, addItem, updateIncome, updateBill }),
  );
  return (accountId: number, item: NewItem, onFound?: (item: NewItem) => void) =>
    save(token, accountId, knownIds, item, onFound);
}
