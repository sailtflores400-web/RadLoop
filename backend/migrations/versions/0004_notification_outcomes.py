"""Persist deliberately public answers after an arrangement stops being visible."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("notice", sa.Column("content", sa.String(), nullable=True))


def downgrade():
    op.drop_column("notice", "content")
