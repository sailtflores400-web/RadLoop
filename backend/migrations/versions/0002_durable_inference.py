"""durable inference and reconciliation"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "worker_heartbeat",
        sa.Column("config_key", sa.String(), nullable=False),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_worker_heartbeat")),
    )
    op.create_table(
        "inference_job",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("doctor_id", sa.String(), nullable=True),
        sa.Column("target_id", sa.String(), nullable=True),
        sa.Column("round_id", sa.String(), nullable=True),
        sa.Column("request_key", sa.String(), nullable=False),
        sa.Column("config_key", sa.String(), nullable=False),
        sa.Column("scope", sa.String(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("mapping", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "metadata_snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("stage", sa.String(), nullable=False),
        sa.Column("available_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_token", sa.String(), nullable=True),
        sa.Column("failures", sa.Integer(), nullable=False),
        sa.Column("last_error", sa.String(), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("retry_of", sa.String(), nullable=True),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["doctor_id"],
            ["account.id"],
            name=op.f("fk_inference_job_doctor_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_inference_job_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["retry_of"],
            ["inference_job.id"],
            name=op.f("fk_inference_job_retry_of_inference_job"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_inference_job_round_id_followup_round"),
        ),
        sa.ForeignKeyConstraint(
            ["target_id"], ["target.id"], name=op.f("fk_inference_job_target_id_target")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_inference_job")),
        sa.UniqueConstraint("request_key", name=op.f("uq_inference_job_request_key")),
    )
    op.create_index(
        "claim_ready",
        "inference_job",
        ["status", "available_at", "lease_until"],
        unique=False,
    )
    op.create_index(
        op.f("ix_inference_job_patient_id"),
        "inference_job",
        ["patient_id"],
        unique=False,
    )
    op.create_table(
        "candidate_set",
        sa.Column("job_id", sa.String(), nullable=False),
        sa.Column("validated", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["job_id"],
            ["inference_job.id"],
            name=op.f("fk_candidate_set_job_id_inference_job"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_candidate_set")),
        sa.UniqueConstraint("job_id", name=op.f("uq_candidate_set_job_id")),
    )
    op.create_table(
        "job_attempt",
        sa.Column("job_id", sa.String(), nullable=False),
        sa.Column("worker", sa.String(), nullable=False),
        sa.Column("stage", sa.String(), nullable=False),
        sa.Column("wait_ms", sa.Integer(), nullable=False),
        sa.Column("elapsed_ms", sa.Integer(), nullable=True),
        sa.Column("error", sa.String(), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["job_id"],
            ["inference_job.id"],
            name=op.f("fk_job_attempt_job_id_inference_job"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_job_attempt")),
    )
    op.create_index(
        op.f("ix_job_attempt_job_id"), "job_attempt", ["job_id"], unique=False
    )
    op.create_table(
        "review_issue",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("round_id", sa.String(), nullable=True),
        sa.Column("target_id", sa.String(), nullable=True),
        sa.Column("job_id", sa.String(), nullable=True),
        sa.Column("recommendation_id", sa.String(), nullable=True),
        sa.Column("signature", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("summary", sa.String(), nullable=False),
        sa.Column("action", sa.String(), nullable=False),
        sa.Column("note", sa.String(), nullable=False),
        sa.Column("basis", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["job_id"],
            ["inference_job.id"],
            name=op.f("fk_review_issue_job_id_inference_job"),
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_review_issue_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["recommendation_id"],
            ["recommendation.id"],
            name=op.f("fk_review_issue_recommendation_id_recommendation"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_review_issue_round_id_followup_round"),
        ),
        sa.ForeignKeyConstraint(
            ["target_id"], ["target.id"], name=op.f("fk_review_issue_target_id_target")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_review_issue")),
    )
    op.create_index(
        op.f("ix_review_issue_patient_id"), "review_issue", ["patient_id"], unique=False
    )
    op.create_index(
        op.f("ix_review_issue_round_id"), "review_issue", ["round_id"], unique=False
    )
    op.create_index(
        "one_pending_issue",
        "review_issue",
        ["signature"],
        unique=True,
        postgresql_where=sa.text("status='PENDING_REVIEW'"),
    )
    op.create_table(
        "issue_support",
        sa.Column("finding_id", sa.String(), nullable=False),
        sa.Column("result_id", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["finding_id"],
            ["review_issue.id"],
            name=op.f("fk_issue_support_finding_id_review_issue"),
        ),
        sa.ForeignKeyConstraint(
            ["result_id"],
            ["candidate_set.id"],
            name=op.f("fk_issue_support_result_id_candidate_set"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_issue_support")),
        sa.UniqueConstraint(
            "finding_id",
            "result_id",
            name=op.f("uq_issue_support_finding_id_result_id"),
        ),
    )
    op.create_index(
        op.f("ix_issue_support_finding_id"),
        "issue_support",
        ["finding_id"],
        unique=False,
    )


def downgrade():
    raise RuntimeError(
        "Destructive rollback disabled. Restore a verified backup into a separate instance."
    )
