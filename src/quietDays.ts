// Quiet days in the list of days: a run of days with no money in or out is shown as one row, which opens to
// show those days. The website and the phone app keep identical copies of this file.
import { dayStatus } from "./calendar";

type Day = { date: string; closing_balance: string | number; events: readonly unknown[] };

/** A day shown on its own, or a run of quiet days shown as one row. */
export type ListEntry<D extends Day> =
  | { kind: "day"; day: D }
  | { kind: "quiet"; key: string; days: D[]; balance: D["closing_balance"] };

/** A single quiet day stays a day: one row either way, and its own row says more. */
export const SHORTEST_QUIET_RUN = 2;

/** The next date, in UTC so a change to or from summer time never skips or repeats one. */
function nextDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/** The first day at the lowest balance, as the sentence at the top of Projection finds it. */
function lowestOf(days: Day[]) {
  if (!days.length) return undefined;
  return days.reduce((lowest, day) =>
    Number(day.closing_balance) < Number(lowest.closing_balance) ? day : lowest,
  ).date;
}

/**
 * The rows for the list. `shown` are the days the list would show, in order; `plan` is every projected day.
 * A day is never put in a group when it has a payment, ends below zero or under the cushion, is today, or is
 * the lowest day, of the whole plan or from today on. A group's days are one after another with the same
 * balance, so the balance it shows is every one of its days' balance.
 */
export function listEntries<D extends Day>(
  shown: D[],
  plan: D[],
  today: string,
  cushion: string | number,
): ListEntry<D>[] {
  const lowest = new Set([lowestOf(plan), lowestOf(plan.filter((day) => day.date >= today))]);
  const stays = (day: D) =>
    day.events.length > 0 ||
    dayStatus(day.closing_balance, cushion) !== "ok" ||
    day.date === today ||
    lowest.has(day.date);
  const entries: ListEntry<D>[] = [];
  let run: D[] = [];
  const endRun = () => {
    if (run.length >= SHORTEST_QUIET_RUN)
      entries.push({ kind: "quiet", key: run[0].date, days: run, balance: run[0].closing_balance });
    else entries.push(...run.map((day) => ({ kind: "day" as const, day })));
    run = [];
  };
  for (const day of shown) {
    if (stays(day)) {
      endRun();
      entries.push({ kind: "day", day });
      continue;
    }
    const last = run[run.length - 1];
    if (
      last &&
      (nextDate(last.date) !== day.date ||
        Number(last.closing_balance) !== Number(day.closing_balance))
    )
      endRun();
    run.push(day);
  }
  endRun();
  return entries;
}

type Quiet = { days: Day[]; balance: string | number };
type Words = (date: string) => string;

/** The first and last dates, such as "Dec 29" and "Jan 3". A date never wraps inside itself at a large text size. */
export function quietEnds(group: Quiet, short: Words) {
  const date = (day: Day) => short(day.date).replace(/ /g, "\u00a0");
  return [date(group.days[0]), date(group.days[group.days.length - 1])] as const;
}

/** "Dec 29 to Jan 3", as the row shows it. */
export const quietDates = (group: Quiet, short: Words) => quietEnds(group, short).join(" to ");

/** "No payments for 6 days". */
export const quietWords = (group: Quiet) => `No payments for ${group.days.length} days`;

/**
 * What the phone's screen reader says for the row. Whether it is open is said apart, by its expanded state:
 * "Tuesday, December 29 to Sunday, January 3: No payments for 6 days. Balance $859".
 */
export const quietLabel = (group: Quiet, long: Words, money: (balance: string) => string) =>
  `${long(group.days[0].date)} to ${long(group.days[group.days.length - 1].date)}: No payments for ${group.days.length} days. Balance ${money(String(group.balance))}`;
