"""Keep transport observations on the attempt, separate from business outcomes."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    # Never infer prior requests or service health from a lease or a heartbeat.
    op.add_column("job_attempt", sa.Column("transport", postgresql.JSONB()))
    op.add_column("worker_heartbeat", sa.Column("model_status", sa.String()))


def downgrade():
    op.drop_column("worker_heartbeat", "model_status")
    op.drop_column("job_attempt", "transport")
