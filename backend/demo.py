from datetime import date, timedelta
from decimal import Decimal

from .core.business_days import shift_business_day
from .core.models import Account, Bill, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from .core.projection import project

DEMO_LIFETIME = timedelta(hours=24)
MAX_DEMO_USERS = 500
_CUSHION = Decimal("85")


def _payday(as_of: date) -> date:
    """First business day at least nine days out that shares a month with the bill due three days earlier.

    The optimizer only moves a bill within its own month. A short wait also lands the next paycheck before next month's rent.
    """
    payday = as_of + timedelta(days=9)
    while (payday - timedelta(days=3)).month != payday.month or shift_business_day(payday, -1) != payday:
        payday += timedelta(days=1)
    return payday


def sample_plan(as_of: date) -> tuple[Account, list[IncomeSource], list[Bill]]:
    """Synthetic plan that dips below zero just before payday and is fixed by moving one bill."""
    payday = _payday(as_of)

    def rule(kind: RecurrenceType, anchor: date) -> RecurrenceRule:
        return RecurrenceRule(kind, anchor)

    monthly = RecurrenceType.MONTHLY
    essentials = [
        Bill("Rent", Decimal("1150"), rule(monthly, as_of + timedelta(days=2)), Flexibility.FIXED),
        Bill("Electricity", Decimal("120"), rule(monthly, as_of + timedelta(days=4)), Flexibility.FIXED, variance_pct=Decimal("10")),
        Bill("Groceries", Decimal("110"), rule(RecurrenceType.WEEKLY, as_of + timedelta(days=3)), Flexibility.FIXED),
    ]
    card_due = payday + timedelta(days=4)
    movable = [
        Bill("Car insurance", Decimal("560"), rule(RecurrenceType.ONCE, payday - timedelta(days=3)), Flexibility.FLEXIBLE),
        Bill("Credit card", Decimal("450"), rule(monthly, card_due), Flexibility.WINDOW, window_start=card_due.day, window_end=min(card_due.day + 5, 31)),
    ]
    # Start with just enough to cover the essentials before payday, whatever today's date is.
    spent = project(Account(Decimal("0"), as_of), [], essentials, (payday - as_of).days)[-1].closing_balance
    income = IncomeSource("Paycheck", Decimal("1700"), rule(RecurrenceType.BIWEEKLY, payday))
    return Account(_CUSHION - spent, as_of), [income], essentials + movable
