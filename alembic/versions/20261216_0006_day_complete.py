"""Record whether a balance already includes everything paid on its date."""

from alembic import op
import sqlalchemy as sa


revision = "20261216_0006"
down_revision = "20261216_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The API adds this column itself when it opens an older SQLite database first.
    if "day_complete" not in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("accounts")}:
        op.add_column("accounts", sa.Column("day_complete", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("accounts", "day_complete")
