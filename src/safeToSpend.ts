// The web and phone apps each have a copy of this file. Keep the two the same.
export type SafeToSpend = { amount: number; shortfall: number; lowDate: string; lastDate: string };

/** Whole cents, rounded down. The small extra stops 1.15 * 100 = 114.99999999999999 from losing a cent. */
export function cents(value: string | number) {
  const exact = Number(value) * 100;
  return Math.floor(exact + Math.abs(exact) * 2 ** -51);
}

/** What could be spent today with every day from today on still ending at or above the cushion. */
export function safeToSpend(
  days: { date: string; closing_balance: string | number }[],
  today: string,
  cushion: string | number,
): SafeToSpend | null {
  const left = days.filter((day) => day.date >= today);
  if (!left.length) return null;
  const low = left.reduce((lowest, day) =>
    Number(day.closing_balance) < Number(lowest.closing_balance) ? day : lowest,
  );
  const room = cents(low.closing_balance) - cents(cushion);
  return {
    amount: Math.max(0, room) / 100,
    shortfall: Math.max(0, -room) / 100,
    lowDate: low.date,
    lastDate: left[left.length - 1].date,
  };
}
