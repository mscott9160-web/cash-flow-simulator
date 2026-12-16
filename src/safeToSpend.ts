// src/safeToSpend.ts and mobile/safeToSpend.ts are the same file. Change both together.

export type SafeToSpend = { amount: number; shortfall: number; lowDate: string; lastDate: string };

/** Variable bills can add up to fractions of a cent, so this counts in millionths of a dollar. */
function millionths(value: string | number) {
  return Math.round(Number(value) * 1_000_000);
}

/**
 * The most that can be spent today while every day from today on still ends at or above the cushion.
 * Null means the projection has no days left.
 */
export function safeToSpend(
  days: { date: string; closing_balance: string | number }[],
  today: string,
  cushion: string | number,
): SafeToSpend | null {
  const left = days.filter((day) => day.date >= today);
  if (!left.length) return null;
  const low = left.reduce((lowest, day) =>
    millionths(day.closing_balance) < millionths(lowest.closing_balance) ? day : lowest,
  );
  // Rounded down to whole cents, so it never promises more than there is.
  const cents = Math.floor((millionths(low.closing_balance) - millionths(cushion)) / 10_000);
  return {
    amount: Math.max(0, cents) / 100,
    shortfall: Math.max(0, -cents) / 100,
    lowDate: low.date,
    lastDate: left[left.length - 1].date,
  };
}
