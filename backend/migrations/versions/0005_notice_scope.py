"""Bind new messages to the exact public version or staff responsibility they refer to."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "notice",
        sa.Column("publication_id", sa.String(), sa.ForeignKey("publication.id")),
    )
    op.add_column(
        "notice", sa.Column("round_id", sa.String(), sa.ForeignKey("followup_round.id"))
    )


def downgrade():
    op.drop_column("notice", "round_id")
    op.drop_column("notice", "publication_id")
