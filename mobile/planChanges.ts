// The decisions behind a few changes to a plan, apart from the screens so that they can be tested.

/**
 * Starts a plan, unless this person already has one, which may have been made on another device or by
 * an earlier try whose reply was lost. A second plan would hide the first.
 */
export async function startPlan(server: {
  findPlan: () => Promise<number | null>;
  isSignedIn: () => Promise<boolean>;
  createPlan: () => Promise<number>;
}) {
  let found: number | null;
  try {
    found = await server.findPlan();
  } catch {
    return { result: "cannotCheck" } as const;
  }
  if (found) return { result: "found", id: found } as const;
  if (!(await server.isSignedIn())) return { result: "signedOut" } as const;
  return { result: "made", id: await server.createPlan() } as const;
}

/**
 * Saves a balance, then reads it back, because the reply has only an id.
 * An older server saves the balance but drops the answer about that day.
 */
export async function saveBalance(
  dayComplete: boolean,
  server: { save: () => Promise<void>; read: () => Promise<{ day_complete?: boolean }> },
) {
  await server.save();
  try {
    return (await server.read()).day_complete === dayComplete ? "saved" : "answerLost";
  } catch {
    return "notRead";
  }
}

type Undone = { item_id: number; bill_name: string; occurrence_date: string };
type Plan = {
  projection: {
    date: string;
    events: { name: string; source_date: string; kind: "income" | "bill" }[];
  }[];
  bills: { item_id: number; enabled: boolean }[];
};

/** What to say when a bill went back to a day that the balance already includes. Needs the plan from after the undo. */
export function undoNote(undone: Undone, plan: Plan, dateLabel: (date: string) => string) {
  const { item_id, bill_name, occurrence_date } = undone;
  const isActive = plan.bills.some((bill) => bill.item_id === item_id && bill.enabled);
  const isCounted = plan.projection.some((day) =>
    day.events.some(
      (event) =>
        event.kind === "bill" && event.name === bill_name && event.source_date === occurrence_date,
    ),
  );
  const isDue = plan.projection.length > 0 && occurrence_date <= plan.projection[0].date;
  return isActive && isDue && !isCounted
    ? `${bill_name} is back on ${dateLabel(occurrence_date)}. Your balance already includes that day, so it is not counted again.`
    : "";
}
