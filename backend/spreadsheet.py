"""The plan as an Excel workbook, for people who want to look at it in a spreadsheet.

Everything a person typed is stored as plain text. A name such as "=HYPERLINK(...)" must never become a formula.
"""

from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO
import re

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from .core.models import Account, Bill, EventKind, Flexibility, ProjectedDay, RecurrenceType
from .storage import ItemRecord


MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DATE_FORMAT = "yyyy-mm-dd"
MONEY_FORMAT = "#,##0.00;-#,##0.00"
PERCENT_FORMAT = "0.00"
# Spreadsheet programs treat text starting with these as a formula, or as the start of one.
FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")
CENT = Decimal("0.01")
# What openpyxl refuses, and what it lets through but XML 1.0 cannot hold: U+FFFE, U+FFFF, and lone surrogates.
UNSAFE_CHARACTERS = re.compile(f"{ILLEGAL_CHARACTERS_RE.pattern}|[\ud800-\udfff\ufffe\uffff]")

# The words the apps use.
REPEATS = {
    RecurrenceType.ONCE: "One time",
    RecurrenceType.WEEKLY: "Weekly",
    RecurrenceType.BIWEEKLY: "Every 2 weeks",
    RecurrenceType.SEMI_MONTHLY: "Twice a month",
    RecurrenceType.MONTHLY: "Monthly",
}
CAN_MOVE = {
    Flexibility.FIXED: "No, only on its date",
    Flexibility.WINDOW: "Yes, between two days of the month",
    Flexibility.FLEXIBLE: "Yes, any working day that month",
}

ITEM_HEADERS = ["Name", "Amount", "Repeats", "First date", "Day of month", "Second day of month", "Varies by %", "On"]
BILL_HEADERS = [*ITEM_HEADERS, "Can move", "Earliest day", "Latest day"]


@dataclass(frozen=True)
class Text:
    """A value that is always stored as text."""

    value: str


@dataclass(frozen=True)
class Money:
    value: Decimal


@dataclass(frozen=True)
class Percent:
    value: Decimal


def file_name(today: date) -> str:
    return f"cash-flow-plan-{today.isoformat()}.xlsx"


def _number(value: Decimal) -> float:
    """Rounded to cents first, so the cell holds the double nearest to the cents shown, not a long tail of digits."""
    return float(value.quantize(CENT, rounding=ROUND_HALF_UP))


def _write(cell, value) -> int:
    """Writes one cell and returns how many characters it shows, for the column width."""
    if value is None:
        return 0
    if isinstance(value, Text):
        # Characters the file format cannot hold. Names can contain them.
        text = UNSAFE_CHARACTERS.sub("\ufffd", value.value)
        cell.value = text
        # openpyxl turns text starting with "=" into a formula, and "#N/A" and the like into errors. Both stay text.
        cell.data_type = "s"
        # What a typed apostrophe does in Excel: kept as text even if the cell is edited.
        cell.quotePrefix = text.startswith(FORMULA_STARTS)
        return max((len(line) for line in text.splitlines()), default=0)
    if isinstance(value, Money):
        cell.value = _number(value.value)
        cell.number_format = MONEY_FORMAT
        return len(f"{cell.value:,.2f}")
    if isinstance(value, Percent):
        cell.value = float(value.value)
        cell.number_format = PERCENT_FORMAT
        return len(f"{cell.value:.2f}")
    if isinstance(value, date):
        cell.value = value
        cell.number_format = DATE_FORMAT
        return len(DATE_FORMAT)
    if isinstance(value, int) and not isinstance(value, bool):
        cell.value = value
        return len(str(value))
    raise TypeError(f"Unexpected value type {type(value).__name__}")


def _sheet(workbook: Workbook, title: str, headers: list[str], rows: list[list]) -> None:
    sheet = workbook.create_sheet(title)
    bold = Font(bold=True)
    widths = [len(header) for header in headers]
    for column, header in enumerate(headers, start=1):
        cell = sheet.cell(row=1, column=column)
        _write(cell, Text(header))
        cell.font = bold
    for row_number, row in enumerate(rows, start=2):
        for column, value in enumerate(row, start=1):
            widths[column - 1] = max(widths[column - 1], _write(sheet.cell(row=row_number, column=column), value))
    for column, width in enumerate(widths, start=1):
        sheet.column_dimensions[get_column_letter(column)].width = min(max(width + 2, 10), 60)
    sheet.freeze_panes = "A2"


def _yes(value: bool) -> Text:
    return Text("Yes" if value else "No")


def _item_row(record: ItemRecord) -> list:
    item = record.item
    rule = item.recurrence
    row = [Text(item.name), Money(item.amount), Text(REPEATS[rule.kind]), rule.anchor, rule.day_of_month, rule.second_day_of_month, Percent(item.variance_pct), _yes(record.enabled)]
    if isinstance(item, Bill):
        row += [Text(CAN_MOVE[item.flexibility]), item.window_start, item.window_end]
    return row


def _moved_on(created_at) -> date | Text | None:
    """Saved as text by the database: "2026-12-21 10:30:00" in SQLite, with fractions and a time zone in PostgreSQL."""
    if created_at is None:
        return None
    try:
        return date.fromisoformat(str(created_at)[:10])
    except ValueError:
        return Text(str(created_at))


def _day_row(day: ProjectedDay, cushion: Decimal) -> list:
    money_in = sum((event.amount for event in day.events if event.kind == EventKind.INCOME), Decimal("0"))
    money_out = -sum((event.amount for event in day.events if event.kind == EventKind.BILL), Decimal("0"))
    return [day.date, Money(money_in), Money(money_out), Money(day.closing_balance), _yes(day.closing_balance < cushion)]


def _mark_type(move: dict) -> str:
    if not move.get("paid_early"):
        return "Moved"
    return "Paid early, already in balance" if move.get("in_balance") else "Paid early"


def build_workbook(email: str | None, account: Account, incomes: list[ItemRecord], bills: list[ItemRecord], overrides: list[dict], days: list[ProjectedDay]) -> bytes:
    workbook = Workbook()
    workbook.remove(workbook.active)
    workbook.properties.creator = "Cash Flow Simulator"
    _sheet(workbook, "Account", ["Email", "Balance", "Balance date", "Cushion"], [[Text(email) if email else None, Money(account.starting_balance), account.as_of, Money(account.cushion)]])
    _sheet(workbook, "Income", ITEM_HEADERS, [_item_row(record) for record in incomes])
    _sheet(workbook, "Bills", BILL_HEADERS, [_item_row(record) for record in bills])
    # Type, last so the other columns keep their places: a move from a suggestion, or a payment the person marked paid early on "Now on".
    _sheet(workbook, "Moved bills", ["Bill", "Was due", "Now on", "Moved on", "Type"], [[Text(move["bill_name"]), move["occurrence_date"], move["new_date"], _moved_on(move["created_at"]), Text(_mark_type(move))] for move in overrides])
    _sheet(workbook, "Next 90 days", ["Date", "Money in", "Money out", "Balance", "Below cushion"], [_day_row(day, account.cushion) for day in days])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()
