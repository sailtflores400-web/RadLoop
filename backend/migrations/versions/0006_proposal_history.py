"""Keep obsolete proposals while permitting a replacement on the same report version."""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

columns = ["round_id", "source_version_id"]
previous = "uq_recommendation_round_id_source_version_id"


def upgrade():
    op.create_index(
        "one_current_recommendation",
        "recommendation",
        columns,
        unique=True,
        postgresql_where=sa.text("status <> 'STALE'"),
    )
    op.drop_constraint(previous, "recommendation", type_="unique")


def downgrade():
    # PostgreSQL rejects the downgrade transaction if it would require erasing history.
    op.create_unique_constraint(previous, "recommendation", columns)
    op.drop_index("one_current_recommendation", table_name="recommendation")
