from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from enum import Enum


class RecurrenceType(str, Enum):
    ONCE = "ONCE"
    WEEKLY = "WEEKLY"
    BIWEEKLY = "BIWEEKLY"
    SEMI_MONTHLY = "SEMI_MONTHLY"
    MONTHLY = "MONTHLY"


class Flexibility(str, Enum):
    FIXED = "FIXED"
    WINDOW = "WINDOW"
    FLEXIBLE = "FLEXIBLE"


class EventKind(str, Enum):
    INCOME = "income"
    BILL = "bill"


@dataclass(frozen=True)
class RecurrenceRule:
    kind: RecurrenceType
    anchor: date
    day_of_month: int | None = None
    second_day_of_month: int | None = None


@dataclass(frozen=True)
class Account:
    starting_balance: Decimal
    as_of: date
    cushion: Decimal = Decimal("0")  # The least the person wants left. Projections ignore it.
    day_complete: bool = False  # The balance already includes everything paid on its date.

    @property
    def first_day(self) -> date:
        """The first day whose bills and income still change the balance."""
        return self.as_of + timedelta(days=self.day_complete)


@dataclass(frozen=True)
class IncomeSource:
    name: str
    amount: Decimal
    recurrence: RecurrenceRule
    variance_pct: Decimal = Decimal("0")


@dataclass(frozen=True)
class Bill:
    name: str
    amount: Decimal
    recurrence: RecurrenceRule
    flexibility: Flexibility
    variance_pct: Decimal = Decimal("0")
    window_start: int | None = None
    window_end: int | None = None
    item_id: int | None = None


@dataclass(frozen=True)
class BillOccurrenceOverride:
    bill_name: str
    occurrence_date: date
    new_date: date
    bill_id: int | None = None
    paid_early: bool = False  # The person paid it on new_date, rather than the optimizer suggesting the move.
    in_balance: bool = False  # Paid on the balance date, and the person said the balance already includes it.


@dataclass(frozen=True)
class Event:
    name: str
    amount: Decimal
    source_date: date
    posted_date: date
    kind: EventKind
    paid_early: bool = False  # A bill paid before source_date, its due date.
    item_id: int | None = None  # The saved bill it belongs to. None for income, and for a bill that is not saved.


@dataclass(frozen=True)
class ProjectedDay:
    date: date
    opening_balance: Decimal
    events: tuple[Event, ...]
    closing_balance: Decimal
