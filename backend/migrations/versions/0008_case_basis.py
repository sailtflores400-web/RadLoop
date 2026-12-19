"""Preserve a plan's exact case version, independently of the current navigation link."""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade():
    # Earlier rows don't say which version the clinician reviewed. Never infer it
    # from the latest publication, a matching target name or the admission date.
    op.add_column(
        "plan_version",
        sa.Column("case_version_id", sa.String(), sa.ForeignKey("case_version.id")),
    )


def downgrade():
    op.drop_column("plan_version", "case_version_id")
