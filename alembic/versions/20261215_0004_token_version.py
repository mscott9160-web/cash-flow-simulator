"""Count password resets, so a reset can end every existing sign-in."""

from alembic import op
import sqlalchemy as sa


revision = "20261215_0004"
down_revision = "20261214_0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The API adds this column itself when it opens an older SQLite database first.
    if "token_version" not in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("users")}:
        op.add_column("users", sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("users", "token_version")
