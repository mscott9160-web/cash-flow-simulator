"""Add the least a person wants left in their account, for each plan."""

from alembic import op
import sqlalchemy as sa


revision = "20261216_0005"
down_revision = "20261215_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The API adds this column itself when it opens an older SQLite database first.
    if "cushion" not in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("accounts")}:
        op.add_column("accounts", sa.Column("cushion", sa.Text(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("accounts", "cushion")
