// The web and phone apps each have a copy of this file. Keep the two the same.
import { cents, safeToSpend, type SafeToSpend } from "./safeToSpend";

type Day = { date: string; closing_balance: string | number };
export type Outlook = {
  lowest: number;
  lowDate: string;
  daysBelowZero: number;
  safe: SafeToSpend;
};
export type Verdict =
  "alreadyBelowZero" | "belowZero" | "alreadyBelowCushion" | "belowCushion" | "stays";

/** What is wrong with a purchase, if anything. */
export function purchaseProblem(
  days: Day[],
  today: string,
  price: string,
  date: string,
): "price" | "date" | "early" | "late" | null {
  if (!/^(\d{1,12}(\.\d{0,2})?|\.\d{1,2})$/.test(price) || Number(price) === 0) return "price";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "date";
  if (date < today) return "early";
  if (!days.length || date > days[days.length - 1].date) return "late";
  return days.some((day) => day.date === date) ? null : "date"; // Such as February 30.
}

function outlook(days: Day[], today: string, cushion: string | number): Outlook | null {
  const safe = safeToSpend(days, today, cushion);
  if (!safe) return null;
  const balances = days.filter((day) => day.date >= today).map((day) => cents(day.closing_balance));
  return {
    lowest: Math.min(...balances) / 100,
    lowDate: safe.lowDate,
    daysBelowZero: balances.filter((balance) => balance < 0).length,
    safe,
  };
}

/** The plan from today on, without and with a purchase that is paid on one day. Null when no days are left. */
export function whatIf(
  days: Day[],
  today: string,
  cushion: string | number,
  price: string,
  date: string,
): { before: Outlook; after: Outlook; verdict: Verdict } | null {
  const paid = days.map((day) =>
    day.date < date
      ? day
      : { ...day, closing_balance: (cents(day.closing_balance) - cents(price)) / 100 },
  );
  const before = outlook(days, today, cushion);
  const after = outlook(paid, today, cushion);
  if (!before || !after) return null;
  let verdict: Verdict = "stays";
  if (before.lowest < 0) verdict = "alreadyBelowZero";
  else if (after.lowest < 0) verdict = "belowZero";
  else if (before.safe.shortfall > 0) verdict = "alreadyBelowCushion";
  else if (after.safe.shortfall > 0) verdict = "belowCushion";
  return { before, after, verdict };
}
