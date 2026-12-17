export function money(value: number) {
  return `${value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** A short amount for the chart. The unit is chosen after rounding, so 999,999 is $1M and not $1000k. */
export function chartBalance(value: number) {
  const size = Math.abs(value);
  if (Math.round(size * 100) < 100_000) return money(value);
  let short = "";
  for (const [unit, name] of [
    [1e3, "k"],
    [1e6, "M"],
    [1e9, "B"],
    [1e12, "T"],
  ] as const) {
    const rounded = Math.round((size / unit) * 10) / 10;
    short = `${value < 0 ? "-" : ""}$${rounded}${name}`;
    if (rounded < 1000) break;
  }
  return short;
}

/** Accepts an amount as people type it, such as $1,200.50. Anything unclear, such as 1200,50, stays as it is. */
export function plainAmount(value: string) {
  const typed = value.replace(/[$\s]/g, "").replace(/[−–]/g, "-");
  return /^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replaceAll(",", "") : typed;
}

/** Whether an amount is clear enough to send. */
export function isAmount(value: string) {
  return /^-?(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(plainAmount(value));
}
