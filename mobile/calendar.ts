// The projection as a month calendar. Only arranges the projected days, never works them out again.
import type { ProjectedDay } from "./api";
import { movedTag, paidTag } from "./paidEarly";
import { cents } from "./safeToSpend";

/** Below zero, under the cushion, fine, or a date the projection does not cover. */
export type DayStatus = "short" | "tight" | "ok" | "outside";

/** The same rules as the website. A cushion only counts when it is above $0. */
export function dayStatus(
  closingBalance: string | number,
  cushion: string | number = 0,
): Exclude<DayStatus, "outside"> {
  const closing = cents(closingBalance);
  const floor = cents(cushion);
  if (closing < 0) return "short";
  if (floor > 0 && closing < floor) return "tight";
  return "ok";
}

/** Colour is never the only sign: each state also has a mark and words. */
export const STATUS: Record<Exclude<DayStatus, "outside">, { mark: string; words: string }> = {
  short: { mark: "−", words: "Below zero" },
  tight: { mark: "~", words: "Under your cushion" },
  ok: { mark: "✓", words: "OK" },
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Sunday first, as the week rows are. */
export const WEEKDAY_HEADERS = WEEKDAYS.map((name) => ({ short: name.slice(0, 2), name }));

const parts = (date: string) => date.split("-").map(Number) as [number, number, number];
/** In UTC, so a change to or from summer time never moves a day. */
const weekday = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month - 1, day)).getUTCDay();
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (number: number) => String(number).padStart(2, "0");

/** A month as YYYY-MM. */
export const monthOf = (date: string) => date.slice(0, 7);

/** "March 2027". */
export function monthTitle(month: string) {
  const [year, number] = parts(month);
  return `${MONTHS[number - 1]} ${year}`;
}

/** "Tuesday, March 4". */
export function longDate(date: string) {
  const [year, month, day] = parts(date);
  return `${WEEKDAYS[weekday(year, month, day)]}, ${MONTHS[month - 1]} ${day}`;
}

/** Every month with at least one projected day, in order. The calendar opens on the first. */
export function calendarMonths(days: ProjectedDay[]) {
  return [...new Set(days.map((day) => monthOf(day.date)))].sort();
}

export type CalendarCell = {
  date: string;
  day: number;
  status: DayStatus;
  /** The phone's own date, only when the projection has it. */
  today?: boolean;
  /** Only for a projected day. */
  projected?: ProjectedDay;
};

/**
 * Sunday to Saturday rows for a month. Dates from the months before and after are left empty.
 * Today is the phone's own date, not the plan's first day, because the balance can be older.
 */
export function monthGrid(
  month: string,
  days: ProjectedDay[],
  cushion: string | number = 0,
  today = "",
) {
  const [year, number] = parts(month);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const cells: (CalendarCell | null)[] = Array(weekday(year, number, 1)).fill(null);
  for (let day = 1; day <= daysIn(year, number); day++) {
    const date = `${month}-${pad(day)}`;
    const projected = byDate.get(date);
    cells.push(
      projected
        ? {
            date,
            day,
            status: dayStatus(projected.closing_balance, cushion),
            projected,
            ...(date === today && { today: true }),
          }
        : { date, day, status: "outside" },
    );
  }
  while (cells.length % 7) cells.push(null);
  const weeks: (CalendarCell | null)[][] = [];
  for (let start = 0; start < cells.length; start += 7) weeks.push(cells.slice(start, start + 7));
  return weeks;
}

const count = (number: number, one: string, many = `${one}s`) =>
  `${number} ${number === 1 ? one : many}`;

/** "Dec 22". */
const shortDay = (date: string) => `${MONTHS[parts(date)[1] - 1].slice(0, 3)} ${parts(date)[2]}`;
/** As the website writes a balance: "$212", "-$340", "$150.50". */
const money = (value: string | number) => {
  const number = Number(value);
  return `${number < 0 ? "-" : ""}$${Math.abs(number).toLocaleString(undefined, { minimumFractionDigits: Number.isInteger(number) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
/** A balance with a real minus sign: −$610. */
const signed = (value: string | number) => money(value).replace("-", "−");

/**
 * "In the week shown: below zero Dec 29 · lowest −$610 on Dec 29", the cushion part after it, for the days of one
 * week or month. It names the period it covers, so it never seems to argue with the shortfall for the whole plan.
 */
function periodSummary(
  inPeriod: ProjectedDay[],
  cushion: string | number,
  period: "week" | "month",
) {
  if (!inPeriod.length) return [];
  const statuses = inPeriod.map((day) => dayStatus(day.closing_balance, cushion));
  const short = inPeriod.filter((_, index) => statuses[index] === "short");
  const tight = statuses.filter((status) => status === "tight").length;
  // The first day that reaches the lowest balance, in cents so equal amounts tie.
  const lowest = inPeriod.reduce((low, day) =>
    cents(day.closing_balance) < cents(low.closing_balance) ? day : low,
  );
  // One run when the short days are next to each other in the projection.
  const first = inPeriod.indexOf(short[0]);
  const oneRun = short.every((day, index) => inPeriod[first + index] === day);
  let below = "no days below zero";
  if (short.length && oneRun) {
    const [start, last] = [short[0].date, short[short.length - 1].date];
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
 * The line above the grid, so a month full of red explains itself. The same as the website:
 * "In the month shown: below zero Dec 22–31 · lowest −$610 on Dec 29 · 8 under your cushion".
 * One unbroken run of days below zero is named by its first and last day ("Dec 29" for one day).
 * Days below zero in more than one run are counted instead: "In the month shown: below zero on 5 days".
 * Without days below zero: "In the month shown: no days below zero · lowest $90 on Dec 20".
 * The cushion part is left out when no day is under the cushion.
 */
export function monthSummary(month: string, days: ProjectedDay[], cushion: string | number = 0) {
  return periodSummary(
    days.filter((day) => monthOf(day.date) === month),
    cushion,
    "month",
  ).join(" · ");
}

/** A date some days later or earlier, in UTC so summer time never moves it. */
function addDays(date: string, by: number) {
  const [year, month, day] = parts(date);
  return new Date(Date.UTC(year, month - 1, day + by)).toISOString().slice(0, 10);
}

/** The Sunday that starts the week of a date, as YYYY-MM-DD. */
export function weekOf(date: string) {
  const [year, month, day] = parts(date);
  return addDays(date, -weekday(year, month, day));
}

/** The Sunday of every week with at least one projected day, in order. As the website. */
export function calendarWeeks(days: ProjectedDay[]) {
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
  days: ProjectedDay[],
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
export function openingMonth(days: ProjectedDay[], cushion: string | number = 0) {
  return openingPeriod(calendarMonths(days), days, monthOf, 7, cushion);
}

/** The week the calendar opens on, as its Sunday, or "" without projected days. */
export function openingWeek(days: ProjectedDay[], cushion: string | number = 0) {
  return openingPeriod(calendarWeeks(days), days, weekOf, 4, cushion);
}

/** Sunday to Saturday from a week's Sunday. Days the plan does not cover are "outside", without data. */
export function weekGrid(
  week: string,
  days: ProjectedDay[],
  cushion: string | number = 0,
  today = "",
): CalendarCell[] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(week, index);
    const day = Number(date.slice(8));
    const projected = byDate.get(date);
    return projected
      ? {
          date,
          day,
          status: dayStatus(projected.closing_balance, cushion),
          projected,
          ...(date === today && { today: true }),
        }
      : { date, day, status: "outside" };
  });
}

/** "Week of Mar 7", named by its Sunday. */
export const weekTitle = (week: string) => `Week of ${shortDay(week)}`;

/**
 * The line above the week, in the month's words, with what is due. The same as the website:
 * "In the week shown: below zero Dec 28–31 · lowest −$610 on Dec 28 · 2 under your cushion · 1 bill".
 * Only the days the projection covers count.
 */
export function weekSummary(week: string, days: ProjectedDay[], cushion: string | number = 0) {
  const inWeek = weekGrid(week, days, cushion).flatMap((cell) =>
    cell.projected ? [cell.projected] : [],
  );
  if (!inWeek.length) return "";
  const events = inWeek.flatMap((day) => day.events);
  return [...periodSummary(inWeek, cushion, "week"), itemCount({ events })].join(" · ");
}

/** "Sun, Dec 20", the start of a week row. */
export const rowDate = (date: string) => `${longDate(date).slice(0, 3)}, ${shortDay(date)}`;

/** A bill or pay as a week row shows it, with a real minus sign: "−$60", "$900". */
export const eventAmount = (amount: string | number) => signed(amount);

/** A balance short enough for a cell, as the website shows it: "$212", "−$340", "$1.2k". */
export function cellAmount(value: string | number) {
  const number = Number(value);
  const whole = Math.round(Math.abs(number));
  const sign = number < 0 && whole > 0 ? "−" : "";
  if (whole < 1000) return `${sign}$${whole}`;
  let short = "";
  for (const [unit, name] of [
    [1e3, "k"],
    [1e6, "M"],
    [1e9, "B"],
    [1e12, "T"],
  ] as const) {
    const rounded = Math.round((Math.max(Math.abs(number), 1000) / unit) * 10) / 10;
    short = `${sign}$${rounded}${name}`;
    if (rounded < 1000) break;
  }
  return short;
}

/*
 * How wide a cell's short text is, in ems, on the wide side: Georgia on the iPhone, the system font on
 * Android, which has no Georgia. Digits are 0.62 em, the minus sign 0.7. "Moved" is in the system font.
 */
const GLYPH_EMS: Record<string, number> = {
  "−": 0.7,
  "-": 0.7,
  ".": 0.3,
  ",": 0.3,
  M: 0.95,
  B: 0.8,
};
const textEms = (text: string) =>
  text === "Moved" ? 3.2 : [...text].reduce((sum, glyph) => sum + (GLYPH_EMS[glyph] ?? 0.62), 0);

/**
 * Whether a month cell's amount or "Moved" fits on one line at 12 points times the phone's text size,
 * in a cell with this much room. A cell leaves out what does not fit, never shrinks it or cuts it short.
 */
export function fitsInCell(text: string, room: number, fontScale: number, size = 12) {
  return room > 0 && textEms(text) * size * fontScale <= room;
}

/**
 * How far a month cell's day number may shrink to fit, as a share of its size at the phone's text size:
 * down to 12 points, never below, at any text size: 0.8 of 15 at the usual size, 12 / 53.6 at iOS's
 * largest (3.571 times), and less shrinking when the phone's text is smaller than usual.
 */
export function numberShrink(fontScale: number, size = 15) {
  return Math.min(1, 12 / (size * fontScale));
}

/** "2 bills", "1 income, 1 bill", or "no payments". */
export function itemCount(day: Pick<ProjectedDay, "events">) {
  const incomes = day.events.filter((event) => event.kind === "income").length;
  const bills = day.events.length - incomes;
  const said = [
    incomes ? count(incomes, "income", "incomes") : "",
    bills ? count(bills, "bill") : "",
  ].filter(Boolean);
  return said.length ? said.join(", ") : "no payments";
}

/**
 * A balance as a month day says it, the same as the website: the cell's own short amount first, and the
 * exact amount after it when the cell rounds: "$240", "$1.6k ($1,640)".
 */
export function shownBalance(value: string | number) {
  const shown = cellAmount(value);
  const exact = money(value);
  return shown.replace("−", "-") === exact ? exact : `${shown} (${exact.replace("-", "−")})`;
}

/**
 * What a screen reader says for a month day, the same as the website:
 * "Tuesday, March 4: $212, under your cushion, 2 bills", with "Today, " first on today, and "Moved" after
 * the amount on a day with a moved payment.
 */
export function dayLabel(cell: CalendarCell, moved = false) {
  if (!cell.projected || cell.status === "outside")
    return `${longDate(cell.date)}: not in this projection`;
  const words = cell.status === "ok" ? "OK" : STATUS[cell.status].words.toLowerCase();
  const balance = `${shownBalance(cell.projected.closing_balance)}${moved ? ", Moved" : ""}`;
  return `${cell.today ? "Today, " : ""}${longDate(cell.date)}: ${balance}, ${words}, ${itemCount(cell.projected)}`;
}

type Event = ProjectedDay["events"][number];
/** Whether the weekend and holiday rule moved a payment. The app passes its own, from `movedByRule`. */
export type IsMoved = (event: Event) => boolean;

/** The tag a payment has in the list: paid early, or moved by the weekend and holiday rule. */
export const eventTag = (event: Event, short: (date: string) => string, isMoved?: IsMoved) =>
  paidTag(event, short) || (isMoved?.(event) ? movedTag(event, short) : "");

/**
 * A month day names its moved payments after its own label, since the cell only says "Moved". The same as
 * the website: ". Rent, Moved from Dec 26". Nothing when none moved.
 */
export function movedSuffix(
  cell: CalendarCell,
  short: (date: string) => string,
  isMoved?: IsMoved,
) {
  const moved = (cell.projected?.events ?? []).filter(
    (event) => !event.paid_early && isMoved?.(event),
  );
  return moved.map((event) => `. ${event.name}, ${movedTag(event, short)}`).join("");
}

/**
 * A month day's full name, the same as the website: its label, and which payments moved and from when.
 * "Monday, December 28: $240, Moved, OK, 1 bill. Rent, Moved from Dec 26".
 */
export function monthDayLabel(
  cell: CalendarCell,
  short: (date: string) => string,
  isMoved?: IsMoved,
) {
  const moved = movedSuffix(cell, short, isMoved);
  return `${dayLabel(cell, Boolean(moved))}${moved}`;
}

/**
 * A week row says what it shows, in the same order, then the rest. The same as the website:
 * "Fri, Dec 18: $940. Phone −$60. OK, 1 bill". A bill marked paid early or moved by the weekend and
 * holiday rule says so, as in the list: "Phone −$60, Paid early (due Dec 28)", "Rent −$700, Moved from Dec 26".
 * Today's row: "Wed, Dec 16, Today: ".
 */
export function weekRowLabel(
  cell: CalendarCell,
  short: (date: string) => string,
  isMoved?: IsMoved,
) {
  if (!cell.projected || cell.status === "outside") return dayLabel(cell);
  const named = cell.projected.events.map((event) => {
    const tag = eventTag(event, short, isMoved);
    return `${event.name} ${eventAmount(event.amount)}${tag ? `, ${tag}` : ""}`;
  });
  const date = `${rowDate(cell.date)}${cell.today ? ", Today" : ""}`;
  return [
    `${date}: ${eventAmount(cell.projected.closing_balance)}`,
    ...(named.length ? [named.join(", ")] : []),
    `${STATUS[cell.status].words}, ${itemCount(cell.projected)}`,
  ].join(". ");
}
