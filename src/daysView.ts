import { useState } from "react";

const DAYS_VIEW_KEY = "cashflow-days-view"; // The phone keeps its own choice under the same name.

/** How the projected days are shown. Month was called Calendar before Week was added. */
export const daysViews = [
  ["list", "List"],
  ["week", "Week"],
  ["month", "Month"],
] as const;
export type DaysView = (typeof daysViews)[number][0];

/** Kept on this device and not cleared on sign-out, like the theme. A missing or unknown value means List. */
export function savedDaysView(): DaysView {
  try {
    const saved = localStorage.getItem(DAYS_VIEW_KEY);
    return daysViews.find(([view]) => view === saved)?.[0] ?? "list";
  } catch {
    return "list";
  }
}

export function saveDaysView(view: DaysView) {
  try {
    localStorage.setItem(DAYS_VIEW_KEY, view);
  } catch {
    /* Storage is full or blocked. The choice still applies until the page is closed. */
  }
}

/** The last view chosen on this device, saved again whenever it changes. */
export function useDaysView() {
  const [view, setView] = useState(savedDaysView);
  const choose = (next: DaysView) => {
    setView(next);
    saveDaysView(next);
  };
  return [view, choose] as const;
}
