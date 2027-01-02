import { chartBalance, money } from "./money";
import { movedTag, paidTag } from "./paidEarly";
import { cents } from "./safeToSpend";

/** How a projected day ends: below zero, under the cushion, or fine. */
export type DayStatus = "short" | "tight" | "ok";

type Day = {
  date: string;
  closing_balance: string | number;
  events?: { kind: "income" | "bill" }[];
};
type NamedDay = Omit<Day, "events"> & {
  events?: {
    kind: "income" | "bill";
    name: string;
    amount: string | number;
    source_date: string;
    posted_date: string;
    paid_early?: boolean;
  }[];
};

/** One square of the month. `null` squares belong to the month before or after. */
export type CalendarCell<D extends Day = Day> = {
  date: string;
  day: number;
  /** "outside" when the plan has no projection for this date. */
  status: DayStatus | "outside";
  projected: D | null;
};

/** The words for each status, as the cells, legend and labels say them. */
export const statusWords: Record<DayStatus, string> = {
  short: "Below zero",
  tight: "Under your cushion",
  ok: "OK",
};

/** The mark beside the colour, so that colour is never the only sign. */
export const statusMarks: Record<DayStatus, string> = {
  short: "−",
  tight: "~",
  ok: "✓",
};

/** Below zero is short. Zero up to the cushion, when there is one, is tight. Exactly the cushion is fine. */
export function dayStatus(closing: string | number, cushion: string | number): DayStatus {
  const balance = cents(closing);
  if (balance < 0) return "short";
  const floor = cents(cushion);
  if (floor > 0 && balance < floor) return "tight";
  return "ok";
}

/** "2027-03" for any date in March 2027. */
export function monthOf(date: string) {
  return date.slice(0, 7);
}

/** Every month that has at least one projected day, in order. */
export function calendarMonths(days: Day[]) {
  return [...new Set(days.map((day) => monthOf(day.date)))].sort();
}

function parts(month: string) {
  const [year, number] = month.split("-").map(Number);
  return { year, number };
}

/** Week rows from Sunday to Saturday. Days of other months are `null`. */
export function monthGrid<D extends Day>(
  days: D[],
  month: string,
  cushion: string | number,
): (CalendarCell<D> | null)[][] {
  const { year, number } = parts(month);
  const first = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const byDate = new Map(days.map((day) => [day.date, day]));
  const cells: (CalendarCell<D> | null)[] = Array.from({ length: first }, () => null);
  for (let day = 1; day <= length; day++) {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const projected = byDate.get(date) ?? null;
    cells.push({
      date,
      day,
      status: projected ? dayStatus(projected.closing_balance, cushion) : "outside",
      projected,
    });
  }
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/** "March 2027". */
export function monthName(month: string, withYear = true) {
  const { year, number } = parts(month);
  // Fixed English, like the weekday headers and the phone.
  return new Date(year, number - 1, 1, 12).toLocaleDateString("en-US", {
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

const count = (number: number, one: string, many = `${one}s`) =>
  `${number} ${number === 1 ? one : many}`;

/** "Dec 22". Fixed English, like the phone. */
export function shortDay(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/** A balance with a real minus sign: −$610. */
const signed = (value: string | number) => money(Number(value)).replace("-", "−");

/**
 * "In the week shown: below zero Dec 29 · lowest −$610 on Dec 29", the cushion part after it, for the days of one
 * week or month. It names the period it covers, so it never seems to argue with the shortfall for the whole plan.
 */
function periodSummary(inPeriod: Day[], cushion: string | number, period: "week" | "month") {
  if (!inPeriod.length) return [];
  const statuses = inPeriod.map((day) => dayStatus(day.closing_balance, cushion));
  const short = inPeriod.filter((_, index) => statuses[index] === "short");
  const tight = statuses.filter((status) => status === "tight").length;
  const lowest = inPeriod.reduce((low, day) =>
    cents(day.closing_balance) < cents(low.closing_balance) ? day : low,
  );
  // One run when the short days are next to each other in the projection.
  const first = inPeriod.indexOf(short[0]);
  const oneRun = short.every((day, index) => inPeriod[first + index] === day);
  let below = "no days below zero";
  if (short.length && oneRun) {
    const [start, last] = [short[0].date, short.at(-1)!.date];
    // A week can run into the next month: "Dec 29–Jan 2".
    const end = monthOf(start) === monthOf(last) ? Number(last.slice(8)) : shortDay(last);
    below =
      start === last ? `below zero ${shortDay(start)}` : `below zero ${shortDay(start)}–${end}`;
  } else if (short.length) below = `below zero on ${count(short.length, "day")}`;
  return [
    `In the ${period} shown: ${below}`,
    `lowest ${signed(lowest.closing_balance)} on ${shortDay(lowest.date)}`,
    tight ? `${tight} under your cushion` : "",
  ].filter(Boolean);
}

/**
 * The line above the grid, so a month full of red explains itself:
 * "In the month shown: below zero Dec 22–31 · lowest −$610 on Dec 29 · 8 under your cushion".
 * One unbroken run of days below zero is named by its first and last day ("Dec 29" for one day).
 * Days below zero in more than one run are counted instead: "In the month shown: below zero on 5 days".
 * Without days below zero: "In the month shown: no days below zero · lowest $90 on Dec 20".
 * The cushion part is left out when no day is under the cushion.
 */
export function monthSummary(days: Day[], month: string, cushion: string | number) {
  return periodSummary(
    days.filter((day) => monthOf(day.date) === month),
    cushion,
    "month",
  ).join(" · ");
}

/** A date some days later or earlier, in UTC so summer time never moves it. */
function addDays(date: string, by: number) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + by)).toISOString().slice(0, 10);
}

/** The Sunday that starts the week of a date, as YYYY-MM-DD. */
export function weekOf(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return addDays(date, -new Date(Date.UTC(year, month - 1, day)).getUTCDay());
}

/** The Sunday of every week that has at least one projected day, in order. */
export function calendarWeeks(days: Day[]) {
  return [...new Set(days.map((day) => weekOf(day.date)))].sort();
}

/**
 * Where the calendar opens: the projection's first month or week, unless the projection only starts near its
 * end. A first month with fewer than 7 projected days, or a first week with fewer than 4, opens on the next one,
 * but only when the next has more projected days and the first has no day below zero or under the cushion.
 * A shortfall is never skipped. The Today button and the arrows still reach the first period.
 */
function openingPeriod(
  periods: string[],
  days: Day[],
  periodOf: (date: string) => string,
  least: number,
  cushion: string | number,
) {
  const [first = "", next] = periods;
  if (!next) return first;
  const inFirst = days.filter((day) => periodOf(day.date) === first);
  const inNext = days.filter((day) => periodOf(day.date) === next);
  const flagged = inFirst.some((day) => dayStatus(day.closing_balance, cushion) !== "ok");
  return inFirst.length < least && inNext.length > inFirst.length && !flagged ? next : first;
}

/** The month the calendar opens on, or "" without projected days. The same on the website and the phone. */
export function openingMonth(days: Day[], cushion: string | number = 0) {
  return openingPeriod(calendarMonths(days), days, monthOf, 7, cushion);
}

/** The week the calendar opens on, as its Sunday, or "" without projected days. */
export function openingWeek(days: Day[], cushion: string | number = 0) {
  return openingPeriod(calendarWeeks(days), days, weekOf, 4, cushion);
}

/** Sunday to Saturday from a week's Sunday. Days the plan does not cover are "outside", without data. */
export function weekGrid<D extends Day>(
  days: D[],
  week: string,
  cushion: string | number,
): CalendarCell<D>[] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(week, index);
    const projected = byDate.get(date) ?? null;
    return {
      date,
      day: Number(date.slice(8)),
      status: projected ? dayStatus(projected.closing_balance, cushion) : "outside",
      projected,
    };
  });
}

/** "Week of Mar 7", named by its Sunday. */
export function weekTitle(week: string) {
  return `Week of ${shortDay(week)}`;
}

/**
 * The line above the week, in the month's words, with what is due:
 * "In the week shown: below zero Dec 28–31 · lowest −$610 on Dec 28 · 2 under your cushion · 1 bill".
 * Only the days the projection covers count.
 */
export function weekSummary<D extends Day>(days: D[], week: string, cushion: string | number) {
  const inWeek = weekGrid(days, week, cushion).flatMap((cell) =>
    cell.projected ? [cell.projected] : [],
  );
  if (!inWeek.length) return "";
  const events = inWeek.flatMap((day) => day.events ?? []);
  return [...periodSummary(inWeek, cushion, "week"), itemsText(events)].join(" · ");
}

/** "Sun, Dec 20", the start of a week row. */
export function rowDate(date: string) {
  return `${longDate(date).slice(0, 3)}, ${shortDay(date)}`;
}

/** A bill or pay as a week row shows it, with a real minus sign: "−$60", "$900". */
export function eventAmount(amount: string | number) {
  return signed(amount);
}

/** A balance short enough for a cell: $212, -$340, $1.2k. */
export function cellAmount(value: string | number) {
  const number = Number(value);
  const whole = Math.round(Math.abs(number));
  const sign = number < 0 && whole > 0 ? "−" : "";
  if (whole < 1000) return `${sign}$${whole}`;
  return chartBalance(Math.sign(number) * Math.max(Math.abs(number), 1000)).replace("-", "−");
}

/** "2 bills", "1 income, 1 bill", or "no payments". The phone says the same. */
export function itemsText(events: { kind: "income" | "bill" }[] = []) {
  const incomes = events.filter((event) => event.kind === "income").length;
  const bills = events.filter((event) => event.kind === "bill").length;
  const named = [incomes && count(incomes, "income"), bills && count(bills, "bill")].filter(
    Boolean,
  );
  return named.length ? named.join(", ") : "no payments";
}

/** "Tuesday, March 4". */
export function longDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

/**
 * A balance as a month day says it: the cell's own short amount first, so the name holds what the cell
 * shows, and the exact amount after it when the cell rounds: "$240", "$1.6k ($1,640)".
 */
export function shownBalance(value: string | number) {
  const shown = cellAmount(value);
  const exact = money(Number(value));
  return shown.replace("−", "-") === exact ? exact : `${shown} (${exact.replace("-", "−")})`;
}

/**
 * What a screen reader says for a month day: "Tuesday, March 4: $212, under your cushion, 2 bills".
 * The device's own date today starts with "Today, ". A day with a moved payment says "Moved" after the
 * amount, as the cell shows it.
 */
export function dayLabel(day: Day, cushion: string | number, today = "", moved = false) {
  const date = `${day.date === today ? "Today, " : ""}${longDate(day.date)}`;
  const status = statusWords[dayStatus(day.closing_balance, cushion)];
  const words = status === "OK" ? status : status.toLowerCase();
  const balance = `${shownBalance(day.closing_balance)}${moved ? ", Moved" : ""}`;
  return `${date}: ${balance}, ${words}, ${itemsText(day.events)}`;
}

type Event = NonNullable<NamedDay["events"]>[number];
/** Whether the weekend and holiday rule moved a payment. Each app passes its own, from `movedByRule`. */
export type IsMoved<E extends Event = Event> = (event: E) => boolean;

/** The tag a payment has in the list: paid early, or moved by the weekend and holiday rule. */
export const eventTag = <E extends Event>(
  event: E,
  short: (date: string) => string,
  isMoved?: IsMoved<E>,
) => paidTag(event, short) || (isMoved?.(event) ? movedTag(event, short) : "");

/**
 * A month day names its moved payments after its own label, since the cell only says "Moved":
 * ". Rent, Moved from Dec 26". Nothing when none moved.
 */
export function movedSuffix<E extends Event>(
  day: { events?: E[] },
  short: (date: string) => string,
  isMoved?: IsMoved<E>,
) {
  const moved = (day.events ?? []).filter((event) => !event.paid_early && isMoved?.(event));
  return moved.map((event) => `. ${event.name}, ${movedTag(event, short)}`).join("");
}

/**
 * A month day's full name: its label, and which payments moved and from when.
 * "Monday, December 28: $240, Moved, OK, 1 bill. Rent, Moved from Dec 26".
 */
export function monthDayLabel<E extends Event>(
  day: Day & { events?: E[] },
  cushion: string | number,
  today: string,
  short: (date: string) => string,
  isMoved?: IsMoved<E>,
) {
  const moved = movedSuffix(day, short, isMoved);
  return `${dayLabel(day, cushion, today, Boolean(moved))}${moved}`;
}

/**
 * A week row says what it shows, in the same order, then the rest: the date, the balance, each bill and
 * pay with its tag, then the status and count. "Fri, Dec 18: $940. Phone −$60. OK, 1 bill". A bill marked
 * paid early or moved by the weekend and holiday rule says so, as in the list:
 * "Phone −$60, Paid early (due Dec 28)", "Rent −$700, Moved from Dec 26". Today's row: "Wed, Dec 16, Today: ".
 */
export function weekRowLabel<E extends Event>(
  day: Omit<NamedDay, "events"> & { events?: E[] },
  cushion: string | number,
  today: string,
  short: (date: string) => string,
  isMoved?: IsMoved<E>,
) {
  const named = (day.events ?? []).map((event) => {
    const tag = eventTag(event, short, isMoved);
    return `${event.name} ${eventAmount(event.amount)}${tag ? `, ${tag}` : ""}`;
  });
  const date = `${rowDate(day.date)}${day.date === today ? ", Today" : ""}`;
  const status = statusWords[dayStatus(day.closing_balance, cushion)];
  return [
    `${date}: ${eventAmount(day.closing_balance)}`,
    ...(named.length ? [named.join(", ")] : []),
    `${status}, ${itemsText(day.events)}`,
  ].join(". ");
}
