// Marking one bill payment as paid early, and why a payment is counted on another day than its own.
// The website and the phone app keep identical copies of this file.
// The server checks every rule again and explains a refusal; these only choose what to show.

/** How many days before its due date a payment can be marked paid, as the server allows. */
export const MOST_DAYS_EARLY = 31;

type Shown = { kind: "income" | "bill"; paid_early?: boolean };
type Posted = { source_date: string; posted_date: string; paid_early?: boolean };
type Mark = { occurrence_date: string; paid_early?: boolean; in_balance?: boolean };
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

/**
 * The last day that can be chosen: the day the payment is counted, when that is after its due date. A fixed bill
 * due on a weekend is counted on the next working day, and a suggestion may have moved it later.
 */
export const latestPaidDate = (event: Posted) =>
  event.posted_date > event.source_date ? event.posted_date : event.source_date;

/** Today, unless that cannot be chosen: then the last day that can be, or the first. */
export function startingPaidDate(today: string, due: string, latest = due) {
  if (today > latest) return latest;
  const earliest = earliestPaidDate(due);
  return today < earliest ? earliest : today;
}

/** Only a bill that is not already marked has the button. */
export const canMarkPaid = (event: Shown) => event.kind === "bill" && !event.paid_early;

export const paidQuestion = (bill: string) => `When did you pay ${bill}?`;

export const paidHelp = (due: string, short: ShortDate, latest = due) =>
  `Due ${short(due)}${latest > due ? `, counted on ${short(latest)}` : ""}. You can pick up to ${MOST_DAYS_EARLY} days early.`;

export const paidNotice = (
  bill: string,
  due: string,
  paid: string,
  short: ShortDate,
  inBalance = false,
) =>
  `${bill}, due ${short(due)}, marked paid on ${short(paid)}.${inBalance ? " It is already in your balance, so it is not taken off again." : ""}`;

/** The plan's starting balance: its date, the amount as shown, and whether everything paid that day is already in it. */
export type Balance = { date: string; amount: string; complete: boolean };

/**
 * Whether to ask if the payment is already in the balance. Only a payment on the balance's own date can be,
 * and only when that day is not marked complete: a complete day already includes it.
 */
export const asksInBalance = (paid: string, balance?: Balance | null) =>
  Boolean(balance && !balance.complete && paid === balance.date);

export const inBalanceQuestion = (amount: string) =>
  `Is this payment already in your balance of ${amount}?`;

/** Said under the question once it is answered. */
export const inBalanceNote = (inBalance: boolean, paid: string, short: ShortDate) =>
  inBalance
    ? "It will not be taken off your balance again."
    : `It will be taken off your balance on ${short(paid)}.`;

export const IN_BALANCE_UNANSWERED = "Choose yes or no.";

/**
 * What the form sends for "already in your balance": false when the question is not asked, the answer when it is,
 * or null while it still needs one, so the form asks first.
 */
export const inBalanceToSend = (paid: string, balance: Balance | null, answer: boolean | null) =>
  asksInBalance(paid, balance) ? answer : false;

/** An answer is about one day, so a new date asks again. */
export const answerAfterDateChange = (before: string, after: string, answer: boolean | null) =>
  before === after ? answer : null;

/** What POST .../paid-early is sent. Older servers know only the dates, so in_balance is there only when true. */
export const paidEarlyBody = (due: string, paid: string, inBalance = false) => ({
  due_date: due,
  paid_date: paid,
  ...(inBalance ? { in_balance: true as const } : {}),
});

/** The tag beside a payment in the projection, or "" for one that is not marked. */
export function paidTag(event: Posted, short: ShortDate) {
  if (!event.paid_early) return "";
  return event.posted_date === event.source_date
    ? "Paid"
    : `Paid early (due ${short(event.source_date)})`;
}

type Dated = Posted & Shown & { name: string; item_id?: number | null };

/**
 * Whether the weekend and holiday rule moved this payment, as backend/core/projection.py does: money coming in on a
 * day that is not a business day comes on the business day before, and a bill that cannot move is paid on the next
 * business day. A bill that can move is counted on its own date, so only a suggestion moves it.
 */
export function movedByRule(
  event: Dated,
  bills: {
    item_id: number;
    kind?: string;
    name: string;
    enabled?: boolean;
    flexibility?: string;
  }[],
) {
  if (event.kind === "income") return event.posted_date < event.source_date;
  if (event.paid_early || event.posted_date <= event.source_date) return false;
  return billOf(event, bills)?.flexibility === "FIXED";
}

/** The tag beside a payment the weekend and holiday rule moved. */
export const movedTag = (event: Posted, short: ShortDate) =>
  `Moved from ${short(event.source_date)}`;

/** Why it moved, in the day's details. */
export const movedNote = (event: Dated, short: ShortDate) =>
  event.kind === "income"
    ? `${event.name} is due ${short(event.source_date)}, a weekend or holiday, so it comes in on the business day before.`
    : `${event.name} is due ${short(event.source_date)}, a weekend or holiday, so it is paid on the next business day.`;

/** Under a list of days that has a moved payment in it. */
export const MOVED_RULE =
  "Dates on a weekend or holiday move: a bill that cannot move is paid on the next business day, and money coming in arrives on the business day before.";

/** Said once a mark is undone. `counted` is whether the balance already includes its due date. */
export const unmarkedNote = (bill: string, due: string, short: ShortDate, counted: boolean) =>
  counted
    ? `${bill} is no longer marked paid early. It was due ${short(due)}, which your balance already includes, so it is not counted again.`
    : `${bill} is no longer marked paid early.`;

/** The button's name. Two bills with one name on a day are told apart by their amounts. */
export function markButtonName(
  event: { name: string; kind: string },
  events: { name: string; kind: string }[],
  amount: string,
) {
  const twins = events.filter((other) => other.kind === "bill" && other.name === event.name);
  return `I paid this early: ${event.name}${twins.length > 1 ? `, ${amount}` : ""}`;
}

/** Keeps each payment's form apart, also for two bills with one name. */
export const paymentKey = (event: { name: string; item_id?: number | null; source_date: string }) =>
  `${event.item_id ?? event.name}|${event.source_date}`;

/** How a saved mark is described beside its Undo button, or "" for a move from a suggestion. */
export const markWords = (mark: Mark, short: ShortDate) =>
  mark.paid_early
    ? `Paid early, was due ${short(mark.occurrence_date)}${mark.in_balance ? ", already in your balance" : ""}`
    : "";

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

type SavedMark = {
  item_id: number;
  occurrence_date: string;
  new_date: string;
  paid_early?: boolean;
};

/** How many payments of one bill are marked paid early and still in the plan, which starts on `planStart`. */
export const marksOn = (itemId: number, marks: SavedMark[], planStart: string) =>
  marks.filter(
    (mark) =>
      mark.paid_early &&
      mark.item_id === itemId &&
      (mark.occurrence_date >= planStart || mark.new_date >= planStart),
  ).length;

/** Shown in the edit form once a bill's dates change. The server removes marks that no longer match a payment. */
export function marksWarning(count: number) {
  if (!count) return "";
  const one = count === 1;
  return `This bill has ${count} ${one ? "payment" : "payments"} marked paid early. If the new dates no longer include ${one ? "that payment, the mark is" : "a payment, its mark is"} removed — mark it again after saving if you need to.`;
}
