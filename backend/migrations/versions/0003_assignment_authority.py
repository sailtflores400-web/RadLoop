"""Keep coordinator ownership after refusal or staff removal."""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "execution_task",
        sa.Column(
            "requires_coordination",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    # Legacy unaccepted records do not say whether an assignment is the first one.
    op.execute(
        "UPDATE execution_task SET requires_coordination=TRUE WHERE status IN ('PENDING_ASSIGNMENT','PENDING_ACCEPTANCE')"
    )
    op.alter_column("execution_task", "requires_coordination", server_default=None)


def downgrade():
    op.drop_column("execution_task", "requires_coordination")
