// The web and phone apps each have a copy of this file. Keep the two the same.
import { ordinal } from "./twiceAMonth";

type Move = { original_date: string; new_date: string; after_negative_days: number };
type Day = { date: string; closing_balance: string | number };
type Bill = {
  enabled: boolean;
  flexibility?: string | null;
  window_start?: number | null;
  window_end?: number | null;
};
export type SuggestionState =
  | "ended"
  | "empty"
  | "clear"
  | "oldDates"
  | "fixes"
  | "more"
  | "partial"
  | "noneMovable"
  | "noHelp";

/** What the suggestion panel should say. The first match wins. */
export function suggestionState(
  days: Day[],
  today: string,
  incomes: unknown[],
  bills: Bill[],
  optimization: { before_negative_days: number; moves: Move[] },
): SuggestionState {
  const { before_negative_days, moves } = optimization;
  const move = moves[0];
  if (!days.some((day) => day.date >= today)) return "ended";
  if (!incomes.length && !bills.length && before_negative_days === 0) return "empty";
  if (before_negative_days === 0) return "clear";
  if (move) {
    if (move.original_date < today || move.new_date < today) return "oldDates";
    if (move.after_negative_days === 0) return "fixes";
    return moves.length > 1 ? "more" : "partial";
  }
  const canMove = bills.some((bill) => bill.enabled && (bill.flexibility ?? "FIXED") !== "FIXED");
  return canMove ? "noHelp" : "noneMovable";
}

/** Whether the panel shows a move that can be applied. */
export const showsMove = (state: SuggestionState) =>
  state === "fixes" || state === "more" || state === "partial";

/** The first day below $0 from today on, or before today if that is the only one. */
export function firstDayBelowZero(days: Day[], today: string) {
  const below = days.filter((day) => Number(day.closing_balance) < 0);
  return (below.find((day) => day.date >= today) ?? below[0])?.date;
}

/** The words for each state. Dates and amounts come in ready to read, such as "Dec 18" and "$100". */
export function suggestionWords(
  state: SuggestionState,
  words: {
    lastDay: string;
    /** Only when the plan goes below the cushion. */
    cushion?: string;
    belowZero?: string;
    move?: { bill: string; from: string; to: string };
  },
): { heading: string; text: string } {
  const { lastDay, cushion, belowZero, move } = words;
  const moving = move ? `Move ${move.bill} from ${move.from} to ${move.to}` : "";
  const below = `Your plan goes below $0${belowZero ? ` on ${belowZero}` : ""}`;
  const helps = "This change helps, but some days would still be below $0.";
  switch (state) {
    case "ended":
      return {
        heading: "Update your balance",
        text: `Your plan ended on ${lastDay}. Update your balance to see what is ahead.`,
      };
    case "empty":
      return {
        heading: "Nothing to check yet",
        text: "Add your income and bills to see what is ahead.",
      };
    case "clear":
      return {
        heading: "No days below $0",
        text: cushion
          ? `Your plan stays at or above $0 through ${lastDay}, but it goes below your ${cushion} cushion. We only suggest changes for days below $0.`
          : `Your plan stays at or above $0 through ${lastDay}.`,
      };
    case "oldDates":
      return {
        heading: "Update your balance",
        text: "The change we found uses a date that has passed. Update your balance to see a new one.",
      };
    case "fixes":
      return { heading: moving, text: "With this change, no days would be below $0." };
    case "more":
      return {
        heading: moving,
        text: `${helps} After you apply it, we will look for another.`,
      };
    case "partial":
      return {
        heading: moving,
        text: `${helps} We did not find another date change that helps.`,
      };
    case "noneMovable":
      return {
        heading: below,
        text: "None of your active bills are marked as able to move, so we have no date change to suggest.",
      };
    case "noHelp":
      return { heading: below, text: "We did not find a bill date change that helps." };
  }
}

/** Shown for partial, noneMovable, and noHelp. */
export const thingsToCheck = [
  "Are the amounts and dates of your bills right?",
  "Is all your income in the plan?",
  "Can a bill be paid on another day? If the company agrees, edit the bill to say so.",
];
export const ONLY_HERE =
  "This only changes your plan here. It does not move a real payment or ask the company for a new date.";
/** On the suggestion card, in the same words as Safe to spend and the what-if result. */
export const NOT_ADVICE = "An estimate from your plan, not financial advice.";
export const BILL_GONE = "This bill is no longer in your plan. Refresh to see a new suggestion.";

const between = ({ window_start, window_end }: Bill) =>
  `between the ${ordinal(window_start ?? 1)} and ${ordinal(window_end ?? 31)}`;

/** Why we think the bill can move. */
export function movableReason(bill: Bill & { name: string }) {
  const when = bill.flexibility === "WINDOW" ? between(bill) : "on any working day that month";
  return `You told us ${bill.name} can be paid ${when}. If that is wrong, edit the bill.`;
}

/** When a bill can move, for a list, or "" for one that cannot: most cannot, so only those that can say so. */
export function movability(bill: Bill) {
  if (bill.flexibility === "WINDOW") return `Can move ${between(bill)}`;
  return bill.flexibility === "FLEXIBLE" ? "Can move within the month" : "";
}

/** The answers to "Can this bill be paid on another day?" */
export const movabilityChoices = [
  { value: "FIXED", label: "No, only on its date" },
  { value: "WINDOW", label: "Yes, between two days of the month" },
  { value: "FLEXIBLE", label: "Yes, any working day that month" },
] as const;
export const MOVABILITY_QUESTION = "Can this bill be paid on another day?";
export const MOVABILITY_HINT =
  "We only suggest dates you say are possible. Check with the company first. A bill that cannot move and falls on a weekend or holiday is counted on the next working day.";

/** Why the earliest and latest day cannot be saved, if there is a reason. */
export function windowProblem(earliest: string, latest: string): string | null {
  const [start, end] = [Number(earliest), Number(latest)];
  const usable = Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end <= 31;
  return usable && start <= end ? null : "Choose days from 1 to 31, with the earliest day first.";
}
