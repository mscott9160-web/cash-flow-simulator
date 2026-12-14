"""Let sample-data users expire."""

from alembic import op
import sqlalchemy as sa


revision = "20261214_0002"
down_revision = "20260816_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The API adds this column itself when it opens an older SQLite database first.
    if "expires_at" in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("users")}:
        return
    op.add_column("users", sa.Column("expires_at", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "expires_at")
