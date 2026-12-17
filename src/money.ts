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
