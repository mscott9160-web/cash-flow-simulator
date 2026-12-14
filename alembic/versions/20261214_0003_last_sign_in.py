"""Record sign-ins so unused accounts can be deleted after the published retention period."""

from datetime import datetime, timezone

from alembic import op
import sqlalchemy as sa


revision = "20261214_0003"
down_revision = "20261214_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The API adds this column itself when it opens an older SQLite database first.
    if "last_sign_in_at" not in {column["name"] for column in sa.inspect(op.get_bind()).get_columns("users")}:
        op.add_column("users", sa.Column("last_sign_in_at", sa.Text(), nullable=True))
    # Existing users get a full retention period from today.
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    op.execute(sa.text("UPDATE users SET last_sign_in_at = :now WHERE last_sign_in_at IS NULL AND expires_at IS NULL").bindparams(now=now))


def downgrade() -> None:
    op.drop_column("users", "last_sign_in_at")
