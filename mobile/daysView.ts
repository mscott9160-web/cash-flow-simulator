// The last way the projection days were shown on this phone, as the website keeps it in the browser.
import { useState } from "react";
import * as SecureStore from "expo-secure-store";

const DAYS_VIEW_KEY = "cashflow-days-view";

export type DaysView = "list" | "week" | "month";
export const DAYS_VIEWS: { key: DaysView; label: string }[] = [
  { key: "list", label: "List" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
];

/** Read without waiting, like the theme. Kept after signing out. A missing or unknown value means List. */
export function savedDaysView(): DaysView {
  try {
    const saved = SecureStore.getItem(DAYS_VIEW_KEY);
    return DAYS_VIEWS.find(({ key }) => key === saved)?.key ?? "list";
  } catch {
    return "list";
  }
}

/** The last view chosen on this phone, saved again whenever it changes. */
export function useDaysView() {
  const [view, setView] = useState(savedDaysView);
  const choose = (next: DaysView) => {
    setView(next);
    try {
      SecureStore.setItem(DAYS_VIEW_KEY, next);
    } catch {
      /* The choice still applies until the app closes. */
    }
  };
  return [view, choose] as const;
}
