import { chartBalance, money } from "./money";
import { cents } from "./safeToSpend";

/** How a projected day ends: below zero, under the cushion, or fine. */
export type DayStatus = "short" | "tight" | "ok";

type Day = {
  date: string;
  closing_balance: string | number;
  events?: { kind: "income" | "bill" }[];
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

/** The line above the grid, so a month full of red explains itself. */
export function monthSummary(days: Day[], month: string, cushion: string | number) {
  const statuses = days
    .filter((day) => monthOf(day.date) === month)
    .map((day) => dayStatus(day.closing_balance, cushion));
  const short = statuses.filter((status) => status === "short").length;
  const tight = statuses.filter((status) => status === "tight").length;
  const name = monthName(month, false);
  if (!short && !tight) return `${name}: no short days`;
  const said = [
    short ? `${count(short, "day")} below zero` : "",
    tight ? `${short ? tight : count(tight, "day")} under your cushion` : "",
  ];
  return `${name}: ${said.filter(Boolean).join(", ")}`;
}

/** A balance short enough for a cell: $212, -$340, $1.2k. */
export function cellAmount(value: string | number) {
  const number = Number(value);
  const whole = Math.round(Math.abs(number));
  const sign = number < 0 && whole > 0 ? "−" : "";
  if (whole < 1000) return `${sign}$${whole}`;
  return chartBalance(Math.sign(number) * Math.max(Math.abs(number), 1000)).replace("-", "−");
}

/** "2 bills", "1 income, 1 bill", or "no scheduled items". The phone says the same. */
export function itemsText(events: { kind: "income" | "bill" }[] = []) {
  const incomes = events.filter((event) => event.kind === "income").length;
  const bills = events.filter((event) => event.kind === "bill").length;
  const named = [incomes && count(incomes, "income"), bills && count(bills, "bill")].filter(
    Boolean,
  );
  return named.length ? named.join(", ") : "no scheduled items";
}

/** "Tuesday, March 4". */
export function longDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

/** What a screen reader says for a day: "Tuesday, March 4: $212, under your cushion, 2 bills". */
export function dayLabel(day: Day, cushion: string | number) {
  const date = longDate(day.date);
  const status = statusWords[dayStatus(day.closing_balance, cushion)];
  const words = status === "OK" ? status : status.toLowerCase();
  return `${date}: ${money(Number(day.closing_balance))}, ${words}, ${itemsText(day.events)}`;
}
