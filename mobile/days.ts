// Dates as YYYY-MM-DD, always read in the phone's own time zone, never UTC (A3).

/** A day as YYYY-MM-DD. */
export const asText = (day: Date) =>
  [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");

/** The phone's own date. In the evening, UTC is already tomorrow. */
export const today = () => asText(new Date());

/** A time on a YYYY-MM-DD day, noon unless given, or null when it is not a real day. */
export function asDay(value: string, time: [number, number?, number?, number?] = [12]) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!parts) return null;
  const [year, month, date] = parts.slice(1).map(Number);
  const day = new Date(year, month - 1, date, ...time);
  return day.getMonth() === month - 1 && day.getDate() === date ? day : null; // Such as February 30.
}

/** From the start of the first day to the end of the last, so both days can be chosen. */
export function dayLimits(earliest?: string, latest?: string) {
  return {
    minimumDate: (earliest && asDay(earliest, [0])) || undefined,
    maximumDate: (latest && asDay(latest, [23, 59, 59, 999])) || undefined,
  };
}
