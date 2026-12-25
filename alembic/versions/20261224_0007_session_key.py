"""Give each user a random session key, so a reused account number can never match an older sign-in.

token_version stays in place but is no longer read. A later change can remove it.
"""

import secrets

from alembic import op
import sqlalchemy as sa


revision = "20261224_0007"
down_revision = "20261216_0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    sqlite = bind.dialect.name == "sqlite"
    if "session_key" not in {column["name"] for column in sa.inspect(bind).get_columns("users")}:
        # SQLite can add a required column only with a default, which the API also uses when it opens an older file first.
        # Nothing matches an empty key, and the loop below replaces it.
        op.add_column("users", sa.Column("session_key", sa.Text(), nullable=not sqlite, server_default="" if sqlite else None))
    # A different value for each user. A loop, so it works the same in SQLite and PostgreSQL, and running it again fills only what is missing.
    for user_id in bind.execute(sa.text("SELECT id FROM users WHERE session_key IS NULL OR session_key = ''")).scalars().all():
        bind.execute(sa.text("UPDATE users SET session_key = :key WHERE id = :user_id"), {"key": secrets.token_urlsafe(16), "user_id": user_id})
    if not sqlite:
        # The API always makes the key itself. The default is for the previous version of the API, which does not know the column:
        # if the app is rolled back without reversing this migration, it can still create users, and each gets a random key.
        # gen_random_uuid() is built into PostgreSQL 13 and later.
        op.alter_column("users", "session_key", existing_type=sa.Text(), nullable=False, server_default=sa.text("gen_random_uuid()::text"))


def downgrade() -> None:
    if op.get_bind().dialect.name != "sqlite":
        op.alter_column("users", "session_key", existing_type=sa.Text(), server_default=None)
    op.drop_column("users", "session_key")
