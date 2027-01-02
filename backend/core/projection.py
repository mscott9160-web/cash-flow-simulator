from datetime import date, timedelta
from decimal import Decimal

from .business_days import shift_business_day
from .models import Account, Bill, BillOccurrenceOverride, Event, EventKind, Flexibility, IncomeSource, ProjectedDay
from .recurrence import expand_recurrence
from .scheduling import can_move_to


def event_amount(value: Decimal, variance_pct: Decimal) -> Decimal:
    return value * (Decimal("1") + variance_pct / Decimal("100"))


# How far a payment can post from its own date: a bill can move within its month. Looking this far past
# both ends keeps, for example, a bill due before the balance date that was moved to after it.
MAX_SHIFT = timedelta(days=31)

OverrideIndex = dict[tuple[str, date], list[BillOccurrenceOverride]]


def index_overrides(overrides: tuple[BillOccurrenceOverride, ...]) -> OverrideIndex:
    index: OverrideIndex = {}
    for override in overrides:
        index.setdefault((override.bill_name, override.occurrence_date), []).append(override)
    return index


def override_for(bill: Bill, occurrence: date, overrides: OverrideIndex) -> BillOccurrenceOverride | None:
    """The saved move or paid-early mark for this payment, if there is one."""
    for override in overrides.get((bill.name, occurrence), ()):
        if override.bill_id is None or override.bill_id == bill.item_id:
            return override
    return None


def posted_date(bill: Bill, occurrence: date, overrides: OverrideIndex) -> date:
    """The day a bill is paid: the day it was marked paid, where a suggestion moved it, or its own date.

    A move from a suggestion counts only while the bill can still be moved there: not once it is changed to "cannot move",
    and not outside a new window. A paid-early mark always counts, because the person paid it that day.
    """
    override = override_for(bill, occurrence, overrides)
    if override is not None and (override.paid_early or can_move_to(bill, occurrence, override.new_date)):
        return override.new_date
    return shift_business_day(occurrence, 1) if bill.flexibility == Flexibility.FIXED else occurrence


def project(
    account: Account,
    incomes: list[IncomeSource],
    bills: list[Bill],
    horizon_days: int,
    overrides: tuple[BillOccurrenceOverride, ...] = (),
) -> list[ProjectedDay]:
    if horizon_days < 1:
        raise ValueError("horizon_days must be at least 1")
    if horizon_days > 3660:
        raise ValueError("horizon_days cannot exceed 3660")
    first = account.first_day
    end = account.as_of + timedelta(days=horizon_days - 1)
    events: dict[date, list[Event]] = {}
    override_index = index_overrides(overrides)
    for income in incomes:
        for source_date in expand_recurrence(income.recurrence, account.as_of, end + MAX_SHIFT):
            posted = shift_business_day(source_date, -1)
            if first <= posted <= end:
                events.setdefault(posted, []).append(Event(income.name, event_amount(income.amount, income.variance_pct), source_date, posted, EventKind.INCOME))
    for bill in bills:
        for source_date in expand_recurrence(bill.recurrence, account.as_of - MAX_SHIFT, end + MAX_SHIFT):
            posted = posted_date(bill, source_date, override_index)
            if first <= posted <= end:
                override = override_for(bill, source_date, override_index)
                paid_early = override is not None and override.paid_early
                if paid_early and override.in_balance and posted == account.as_of:  # The balance already includes it.
                    continue
                events.setdefault(posted, []).append(Event(bill.name, -event_amount(bill.amount, bill.variance_pct), source_date, posted, EventKind.BILL, paid_early, bill.item_id))
    result: list[ProjectedDay] = []
    balance = account.starting_balance
    for offset in range(horizon_days):
        day = account.as_of + timedelta(days=offset)
        day_events = tuple(sorted(events.get(day, []), key=lambda event: event.name))
        result.append(ProjectedDay(day, balance, day_events, balance + sum((event.amount for event in day_events), Decimal("0"))))
        balance = result[-1].closing_balance
    return result
