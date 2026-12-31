from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from .models import Account, Bill, BillOccurrenceOverride, Flexibility, IncomeSource
from .projection import event_amount, index_overrides, override_for, posted_date, project
from .recurrence import expand_recurrence
from .scheduling import allowed_bill_dates


# Both apps suggest one move at a time, so a longer list only costs time.
MAX_MOVES = 10


@dataclass(frozen=True)
class BillMove:
    bill_name: str
    original_date: date
    new_date: date
    # The whole plan after this move and the ones before it.
    after_min_balance: Decimal
    after_negative_days: int
    item_id: int | None = None  # Two bills can have the same name.


@dataclass(frozen=True)
class OptimizationResult:
    moves: tuple[BillMove, ...]
    before_min_balance: Decimal
    after_min_balance: Decimal
    before_negative_days: int
    after_negative_days: int
    recommendation: str


def _metrics(series: list) -> tuple[Decimal, int]:
    return min(day.closing_balance for day in series), sum(day.closing_balance < 0 for day in series)


class _Ranges:
    """Scores moving one payment by recalculating only the days between its old and new dates."""

    def __init__(self, closings: list[Decimal]):
        self.closings = closings
        size = len(closings)
        nothing = Decimal("Infinity")
        self.min_before, self.min_from = [nothing] * (size + 1), [nothing] * (size + 1)
        self.negative_before = [0] * (size + 1)
        for day in range(size):
            self.min_before[day + 1] = min(self.min_before[day], closings[day])
            self.negative_before[day + 1] = self.negative_before[day] + (closings[day] < 0)
        for day in reversed(range(size)):
            self.min_from[day] = min(self.min_from[day + 1], closings[day])

    def after_move(self, old_day: int, new_day: int, amount: Decimal) -> tuple[Decimal, int]:
        """Minimum balance and negative days. An old day past the end means the payment was not in the projection."""
        first, last = min(old_day, new_day), max(old_day, new_day)
        change = amount if new_day > old_day else -amount
        changed = [balance + change for balance in self.closings[first:last]]
        negative = self.negative_before[-1] - (self.negative_before[last] - self.negative_before[first])
        return min(self.min_before[first], self.min_from[last], *changed), negative + sum(balance < 0 for balance in changed)


def _replace_override(
    overrides: tuple[BillOccurrenceOverride, ...],
    bill_name: str,
    occurrence_date: date,
    new_date: date,
    bill_id: int | None = None,
) -> tuple[BillOccurrenceOverride, ...]:
    replacement = BillOccurrenceOverride(bill_name, occurrence_date, new_date, bill_id)
    result: list[BillOccurrenceOverride] = []
    replaced = False
    for override in overrides:
        if (
            override.bill_name == bill_name
            and override.occurrence_date == occurrence_date
            and (override.bill_id is None or override.bill_id == bill_id)
        ):
            result.append(replacement)
            replaced = True
        else:
            result.append(override)
    if not replaced:
        result.append(replacement)
    return tuple(result)


def _recommendation(moves: tuple[BillMove, ...], before: Decimal, after: Decimal, before_negative: int, after_negative: int) -> str:
    if not moves:
        if before_negative == 0:
            return "No scheduling changes are needed; the projected balance never goes negative."
        return "No allowed bill-date move improves the projected minimum balance."
    move_text = "; ".join(
        f"move {move.bill_name} from {move.original_date.isoformat()} to {move.new_date.isoformat()}"
        for move in moves
    )
    return (
        f"Recommendation: {move_text}. This changes the minimum closing balance from {before:.2f} to {after:.2f} "
        f"and negative days from {before_negative} to {after_negative}."
    )


def optimize_schedule(
    account: Account,
    incomes: list[IncomeSource],
    bills: list[Bill],
    horizon_days: int,
    overrides: tuple[BillOccurrenceOverride, ...] = (),
) -> OptimizationResult:
    baseline = project(account, incomes, bills, horizon_days, overrides)
    before_min, before_negative = _metrics(baseline)
    current_overrides = overrides
    moves: list[BillMove] = []
    current_min, current_negative = before_min, before_negative
    closings = [day.closing_balance for day in baseline]
    first = account.first_day
    end = account.as_of + timedelta(days=horizon_days - 1)
    saved = index_overrides(overrides)
    movable = [
        (bill, occurrence, count * event_amount(bill.amount, bill.variance_pct), [day for day in allowed_bill_dates(bill, occurrence) if first <= day <= end])
        for bill in bills
        if bill.flexibility != Flexibility.FIXED
        for occurrence, count in Counter(expand_recurrence(bill.recurrence, account.as_of, end)).items()  # Two on one date move together.
        if (saved_move := override_for(bill, occurrence, saved)) is None or not saved_move.paid_early  # Already paid, so it cannot move.
    ]

    while current_negative and len(moves) < MAX_MOVES:
        best: tuple[tuple[Decimal, int], Bill, date, date] | None = None
        override_index = index_overrides(current_overrides)
        ranges = _Ranges(closings)
        for bill, occurrence, amount, candidates in movable:
            current_date = posted_date(bill, occurrence, override_index)
            for candidate_date in candidates:
                if candidate_date == current_date:
                    continue
                trial_min, trial_negative = ranges.after_move(
                    (current_date - account.as_of).days if first <= current_date <= end else horizon_days,
                    (candidate_date - account.as_of).days,
                    amount,
                )
                trial_score = (trial_min, -trial_negative)
                if trial_score <= (current_min, -current_negative):
                    continue
                if best is None or trial_score > best[0]:
                    best = (trial_score, bill, occurrence, candidate_date)

        if best is None:
            break
        _, bill, occurrence, new_date = best
        current_overrides = _replace_override(current_overrides, bill.name, occurrence, new_date, bill.item_id)
        series = project(account, incomes, bills, horizon_days, current_overrides)
        closings = [day.closing_balance for day in series]
        current_min, current_negative = _metrics(series)
        moves.append(BillMove(bill.name, occurrence, new_date, current_min, current_negative, bill.item_id))

    move_tuple = tuple(moves)
    return OptimizationResult(
        moves=move_tuple,
        before_min_balance=before_min,
        after_min_balance=current_min,
        before_negative_days=before_negative,
        after_negative_days=current_negative,
        recommendation=_recommendation(move_tuple, before_min, current_min, before_negative, current_negative),
    )


optimize = optimize_schedule