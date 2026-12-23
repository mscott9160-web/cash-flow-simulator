// The projection as a month calendar. Only arranges the projected days, never works them out again.
import type { ProjectedDay } from "./api";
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
  /** Only for a projected day. */
  projected?: ProjectedDay;
};

/** Sunday to Saturday rows for a month. Dates from the months before and after are left empty. */
export function monthGrid(month: string, days: ProjectedDay[], cushion: string | number = 0) {
  const [year, number] = parts(month);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const cells: (CalendarCell | null)[] = Array(weekday(year, number, 1)).fill(null);
  for (let day = 1; day <= daysIn(year, number); day++) {
    const date = `${month}-${pad(day)}`;
    const projected = byDate.get(date);
    cells.push(
      projected
        ? { date, day, status: dayStatus(projected.closing_balance, cushion), projected }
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

/** "March: 4 days below zero, 3 under your cushion", so a month of red explains itself. */
export function monthSummary(month: string, days: ProjectedDay[], cushion: string | number = 0) {
  const name = MONTHS[parts(month)[1] - 1];
  const statuses = days
    .filter((day) => monthOf(day.date) === month)
    .map((day) => dayStatus(day.closing_balance, cushion));
  const short = statuses.filter((status) => status === "short").length;
  const tight = statuses.filter((status) => status === "tight").length;
  if (!short && !tight) return `${name}: no short days`;
  const said = [
    short ? `${count(short, "day")} below zero` : "",
    tight ? `${short ? tight : count(tight, "day")} under your cushion` : "",
  ];
  return `${name}: ${said.filter(Boolean).join(", ")}`;
}

/** "2 bills", "1 income, 1 bill", or "no scheduled items". */
export function itemCount(day: ProjectedDay) {
  const incomes = day.events.filter((event) => event.kind === "income").length;
  const bills = day.events.length - incomes;
  const said = [
    incomes ? count(incomes, "income", "incomes") : "",
    bills ? count(bills, "bill") : "",
  ].filter(Boolean);
  return said.length ? said.join(", ") : "no scheduled items";
}

/** What a screen reader says for a day: "Tuesday, March 4: $212, under your cushion, 2 bills". */
export function dayLabel(cell: CalendarCell, money: (value: string) => string) {
  if (!cell.projected || cell.status === "outside")
    return `${longDate(cell.date)}: not in this projection`;
  const words = cell.status === "ok" ? "OK" : STATUS[cell.status].words.toLowerCase();
  return `${longDate(cell.date)}: ${money(cell.projected.closing_balance)}, ${words}, ${itemCount(cell.projected)}`;
}
