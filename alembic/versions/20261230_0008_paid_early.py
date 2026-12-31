"""Record which moved payments the person paid early, rather than moved on a suggestion.

The previous version of the API does not know the column. Its new rows get the default, so a rollback still works.
"""

from alembic import op
import sqlalchemy as sa


revision = "20261230_0008"
down_revision = "20261224_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The API adds this column itself when it opens an older SQLite database first.
    if "paid_early" not in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("overrides")}:
        op.add_column("overrides", sa.Column("paid_early", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("overrides", "paid_early")
