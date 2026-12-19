// The web and phone apps each have a copy of this file. Keep the two the same.
type Day = { date: string; closing_balance: string | number };

/** What the plan says about the days from today on. The first match wins. */
export function answerState(days: Day[], today: string, hasBills: boolean) {
  const left = days.filter((day) => day.date >= today);
  if (!left.length) return { state: "ended" } as const;
  if (!hasBills) return { state: "noBills" } as const;
  const low = left.reduce((lowest, day) =>
    Number(day.closing_balance) < Number(lowest.closing_balance) ? day : lowest,
  );
  const below = left.find((day) => Number(day.closing_balance) < 0);
  return {
    state: below ? "below" : "above",
    belowDate: below?.date,
    lowest: Number(low.closing_balance),
    lowDate: low.date,
    lastDate: left[left.length - 1].date,
  } as const;
}

/** The sentence at the top of Projection. Each app passes its own way to write a date and an amount. */
export function answerText(
  days: Day[],
  today: string,
  saved: { incomes: unknown[]; bills: unknown[] },
  date: (date: string) => string,
  money: (amount: number) => string,
) {
  const answer = answerState(days, today, saved.bills.length > 0);
  if (answer.state === "ended") return "Update your balance to see what is ahead.";
  if (answer.state === "noBills") return "Add your bills to see if your balance could go below $0.";
  const start = answer.belowDate
    ? `Your balance could go below $0 on ${date(answer.belowDate)}.`
    : `Your balance stays at or above $0 through ${date(answer.lastDate)}.`;
  const lowest = `Its lowest point is ${money(answer.lowest)}, on ${date(answer.lowDate)}.`;
  const noIncome = saved.incomes.length ? "" : " You have not added any income yet.";
  return `${start} ${lowest}${noIncome}`;
}

/** Setup saves everyday spending as a bill with this name. */
export const EVERYDAY_SPENDING = "Everyday spending";
export type SetupPart = "Pay" | "Bills" | "Everyday spending";

const isEveryday = ({ name }: { name: string }) =>
  name.trim().toLowerCase() === EVERYDAY_SPENDING.toLowerCase();

/** The parts of setup that have nothing saved yet, in the order setup asks for them. */
export function missingParts(incomes: unknown[], bills: { name: string }[]): SetupPart[] {
  const missing: SetupPart[] = [];
  if (!incomes.length) missing.push("Pay");
  if (bills.every(isEveryday)) missing.push("Bills");
  if (!bills.some(isEveryday)) missing.push("Everyday spending");
  return missing;
}

type Recurrence = {
  kind: string;
  anchor: string;
  day_of_month?: number | null;
  second_day_of_month?: number | null;
};
type Item = { name: string; amount: string | number; recurrence: Recurrence };

const sameRecurrence = (a: Recurrence, b: Recurrence) =>
  a.kind === b.kind &&
  a.anchor === b.anchor &&
  (a.day_of_month ?? null) === (b.day_of_month ?? null) &&
  (a.second_day_of_month ?? null) === (b.second_day_of_month ?? null);

/**
 * Finds an item that was saved although its reply was lost, so trying again does not add it twice.
 * `knownIds` are the items that were there before the first try.
 */
export function findLostSave<Saved extends Item & { item_id: number }>(
  saved: Saved[],
  knownIds: number[],
  sent: Item,
) {
  return saved.find(
    (item) =>
      !knownIds.includes(item.item_id) &&
      item.name.trim() === sent.name.trim() &&
      Number(item.amount) === Number(sent.amount) &&
      sameRecurrence(item.recurrence, sent.recurrence),
  );
}
