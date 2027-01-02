import calendar
from datetime import date

from .business_days import is_business_day
from .models import Bill, Flexibility


def _day_range(bill: Bill, occurrence: date) -> tuple[int, int]:
    """The first and last day of the occurrence month a bill that can move may use."""
    last_day = calendar.monthrange(occurrence.year, occurrence.month)[1]
    if bill.flexibility == Flexibility.WINDOW:
        start_day = bill.window_start or occurrence.day
        end_day = bill.window_end or occurrence.day
    else:
        start_day, end_day = 1, last_day
    start_day = max(1, min(start_day, last_day))
    return start_day, max(start_day, min(end_day, last_day))


def allowed_bill_dates(bill: Bill, occurrence: date) -> list[date]:
    """Return the business-day dates a movable bill may use in its occurrence month."""
    if bill.flexibility == Flexibility.FIXED:
        return []
    start_day, end_day = _day_range(bill, occurrence)
    return [
        date(occurrence.year, occurrence.month, day)
        for day in range(start_day, end_day + 1)
        if is_business_day(date(occurrence.year, occurrence.month, day))
    ]


def can_move_to(bill: Bill, occurrence: date, new_date: date) -> bool:
    """Whether a move from a suggestion can put this payment on new_date, with the bill as it is now.

    A bill that cannot move stays on its own date, and a bill with a window stays inside it. A move saved before the bill
    was changed is kept but does nothing while this is false. How far a flexible bill can move is checked when it is saved.
    """
    if bill.flexibility == Flexibility.FIXED:
        return False
    if bill.flexibility == Flexibility.WINDOW:
        start_day, end_day = _day_range(bill, occurrence)
        same_month = (new_date.year, new_date.month) == (occurrence.year, occurrence.month)
        return same_month and start_day <= new_date.day <= end_day
    return True
