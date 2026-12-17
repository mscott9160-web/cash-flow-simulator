export const TODAY = "2026-12-16";

export function addDays(date: string, days: number) {
  const result = new Date(`${date}T12:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/** The 90 closing balances the server would send, worked out in whole cents. */
export function plan(start: string, balance: number, events: [date: string, amount: number][]) {
  let cents = Math.round(balance * 100);
  return Array.from({ length: 90 }, (_, index) => {
    const date = addDays(start, index);
    for (const [day, amount] of events) if (day === date) cents += Math.round(amount * 100);
    return { date, closing_balance: (cents / 100).toFixed(2) };
  });
}

export const phone: [string, number] = ["2026-12-18", -60];
export const rent: [string, number] = ["2026-12-28", -700];
export const pay: [string, number] = ["2027-01-04", 900];
export const base = plan(TODAY, 1000, [phone, rent, pay]);
export const oneDay = (closing_balance: string | number) => [{ date: TODAY, closing_balance }];
