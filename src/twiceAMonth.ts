// The web and phone apps each have a copy of this file. Keep the two the same.
/** The server uses the last day of a month that has no 31st, so 31 always means the last day. */
export const LAST_DAY = 31;

/** 1st, 2nd, 3rd, 11th. */
export function ordinal(day: number) {
  const ending =
    day % 100 > 10 && day % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");
  return `${day}${ending}`;
}

/** What the two lists of days offer. Neither list starts with a day chosen. */
export const dayChoices = Array.from({ length: LAST_DAY }, (_, index) => ({
  day: index + 1,
  label: index + 1 === LAST_DAY ? "Last day of the month" : ordinal(index + 1),
}));

type Day = number | null | undefined;

/** Why the two days cannot be saved, if there is a reason. */
export function daysProblem(first: Day, second: Day): string | null {
  if (!first || !second) return "Choose both days.";
  if (first === second) return "Choose two different days.";
  if (Math.min(first, second) >= 28)
    return "Choose days that are further apart. In February, these would fall on the same day.";
  return null;
}

/** The two days as the server saves them, with the earlier one first. Every other repeat choice has none. */
export function daysToSave(kind: string, first: Day, second: Day) {
  if (kind !== "SEMI_MONTHLY" || !first || !second)
    return { day_of_month: null, second_day_of_month: null };
  return { day_of_month: Math.min(first, second), second_day_of_month: Math.max(first, second) };
}

type Recurrence = { kind: string; day_of_month?: Day; second_day_of_month?: Day };

/** Older versions of the app never asked for the days, so the server uses the 1st and 15th. */
export function needsDays({ kind, day_of_month, second_day_of_month }: Recurrence) {
  return kind === "SEMI_MONTHLY" && (!day_of_month || !second_day_of_month);
}

/** How often something repeats, for a list. */
export function repeats(recurrence: Recurrence) {
  const { kind, day_of_month: first, second_day_of_month: second } = recurrence;
  if (kind === "BIWEEKLY") return "Every 2 weeks";
  if (kind !== "SEMI_MONTHLY") return kind[0] + kind.slice(1).toLowerCase();
  if (!first || !second) return "Twice a month";
  const name = (day: number) => (day === LAST_DAY ? "last day" : ordinal(day));
  return `Twice a month, ${name(Math.min(first, second))} and ${name(Math.max(first, second))}`;
}
