"""At most one verified external coordination result per closed round."""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    op.create_index(
        "one_external_receipt",
        "clinical_decision",
        ["round_id"],
        unique=True,
        postgresql_where=sa.text("decision='REVIEW_BOOKING'"),
    )


def downgrade():
    op.drop_index("one_external_receipt", table_name="clinical_decision")
