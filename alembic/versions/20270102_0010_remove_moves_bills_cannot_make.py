"""Remove moves from a suggestion that their bill can no longer make.

Before 2027-01-02 a move stayed when its bill was changed to "cannot move", or to a window that leaves out the new day.
The app now ignores such a move and removes it when the bill is edited; this removes the ones saved before that.

Only moves from a suggestion go (paid_early = 0), and only for:
- a bill that cannot move (flexibility FIXED), or
- a bill with a window (flexibility WINDOW) whose move is not to a day of the window in the due date's own month.
  The window is the earliest to the latest day, each defaulting to the due date's day, kept inside the month, and the
  latest day is never before the earliest.
Paid-early marks, flexible bills' moves, and moves inside a window are kept. Running it again removes nothing more.

The rule is written out here, not imported, so later changes to the app do not change what this migration did.
"""

import calendar
from datetime import date

from alembic import op
import sqlalchemy as sa


revision = "20270102_0010"
down_revision = "20261231_0009"
branch_labels = None
depends_on = None


def _cannot_make(flexibility: str | None, window_start: int | None, window_end: int | None, due: date, new: date) -> bool:
    if flexibility == "FIXED":
        return True
    if flexibility != "WINDOW":
        return False
    last_day = calendar.monthrange(due.year, due.month)[1]
    first = max(1, min(window_start or due.day, last_day))
    last = max(first, min(window_end or due.day, last_day))
    return (new.year, new.month) != (due.year, due.month) or not first <= new.day <= last


def upgrade() -> None:
    connection = op.get_bind()
    rows = connection.execute(sa.text("""SELECT overrides.id, overrides.occurrence_date, overrides.new_date, items.flexibility, items.window_start, items.window_end
        FROM overrides JOIN items ON items.id = overrides.item_id AND items.account_id = overrides.account_id
        WHERE overrides.paid_early = 0 AND items.kind = 'bill' AND items.flexibility IN ('FIXED', 'WINDOW')""")).all()
    stale = [
        row.id
        for row in rows
        if _cannot_make(row.flexibility, row.window_start, row.window_end, date.fromisoformat(row.occurrence_date), date.fromisoformat(row.new_date))
    ]
    for override_id in stale:
        connection.execute(sa.text("DELETE FROM overrides WHERE id = :id AND paid_early = 0"), {"id": override_id})


def downgrade() -> None:
    # Nothing to do: the removed moves did nothing in the plan, and they cannot be restored.
    pass
