// Marking one bill payment as paid early. The website and the phone app keep identical copies of this file.
// The server checks every rule again and explains a refusal; these only choose what to show.

/** How many days before its due date a payment can be marked paid, as the server allows. */
export const MOST_DAYS_EARLY = 31;

type Shown = { kind: "income" | "bill"; paid_early?: boolean };
type Posted = { source_date: string; posted_date: string; paid_early?: boolean };
type Mark = { occurrence_date: string; paid_early?: boolean };
type ShortDate = (date: string) => string;

/** A YYYY-MM-DD day moved by whole days, in the person's own time zone. */
export function addDays(date: string, days: number) {
  const day = new Date(`${date}T12:00:00`);
  day.setDate(day.getDate() + days);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

/** The first day that can be chosen for a payment due on `due`. */
export const earliestPaidDate = (due: string) => addDays(due, -MOST_DAYS_EARLY);

/** Today, unless that cannot be chosen: then the due date, or the first day that can be. */
export function startingPaidDate(today: string, due: string) {
  if (today > due) return due;
  const earliest = earliestPaidDate(due);
  return today < earliest ? earliest : today;
}

/** Only a bill that is not already marked has the button. */
export const canMarkPaid = (event: Shown) => event.kind === "bill" && !event.paid_early;

export const paidQuestion = (bill: string) => `When did you pay ${bill}?`;

export const paidHelp = (due: string, short: ShortDate) =>
  `Due ${short(due)}. You can pick up to ${MOST_DAYS_EARLY} days early.`;

export const paidNotice = (bill: string, due: string, paid: string, short: ShortDate) =>
  `${bill}, due ${short(due)}, marked paid on ${short(paid)}.`;

/** The tag beside a payment in the projection, or "" for one that is not marked. */
export function paidTag(event: Posted, short: ShortDate) {
  if (!event.paid_early) return "";
  return event.posted_date === event.source_date
    ? "Paid"
    : `Paid early (due ${short(event.source_date)})`;
}

/** How a saved mark is described beside its Undo button, or "" for a move from a suggestion. */
export const markWords = (mark: Mark, short: ShortDate) =>
  mark.paid_early ? `Paid early, was due ${short(mark.occurrence_date)}` : "";

/**
 * The saved bill that a payment in the projection belongs to, by its id. A server from before events had ids
 * only gives the name, so then it is the bill with that name.
 */
export function billOf<
  Bill extends { item_id: number; kind?: string; name: string; enabled?: boolean },
>(event: { name: string; item_id?: number | null }, bills: Bill[]) {
  const ownBills = bills.filter((bill) => bill.kind !== "income");
  if (event.item_id != null) return ownBills.find((bill) => bill.item_id === event.item_id);
  const named = ownBills.filter((bill) => bill.name === event.name);
  return named.find((bill) => bill.enabled !== false) ?? named[0];
}
