"""Let sample-data users expire."""

from alembic import op
import sqlalchemy as sa


revision = "20261214_0002"
down_revision = "20260816_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("expires_at", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "expires_at")
