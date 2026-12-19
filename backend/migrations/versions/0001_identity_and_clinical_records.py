"""identity and clinical records"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "audit",
        sa.Column("actor_id", sa.String(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("request_id", sa.String(), nullable=False),
        sa.Column("category", sa.String(), nullable=False),
        sa.Column("action", sa.String(), nullable=False),
        sa.Column("resource", sa.String(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("changes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_audit")),
    )
    op.create_index(op.f("ix_audit_actor_id"), "audit", ["actor_id"], unique=False)
    op.create_index(op.f("ix_audit_request_id"), "audit", ["request_id"], unique=False)
    op.create_index(op.f("ix_audit_resource"), "audit", ["resource"], unique=False)
    op.create_table(
        "challenge",
        sa.Column("digest", sa.String(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_challenge")),
    )
    op.create_table(
        "department",
        sa.Column("code", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("parent_id", sa.String(), nullable=True),
        sa.Column(
            "manager_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("duty_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["parent_id"],
            ["department.id"],
            name=op.f("fk_department_parent_id_department"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_department")),
        sa.UniqueConstraint("code", name=op.f("uq_department_code")),
    )
    op.create_table(
        "policy",
        sa.Column("role", sa.String(), nullable=False),
        sa.Column(
            "permissions", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("scope", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_policy")),
        sa.UniqueConstraint("role", name=op.f("uq_policy_role")),
    )
    op.create_table(
        "settings",
        sa.Column("data", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_settings")),
    )
    op.create_table(
        "account",
        sa.Column("account", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("phone", sa.String(), nullable=True),
        sa.Column("password_hash", sa.String(), nullable=True),
        sa.Column("department_id", sa.String(), nullable=True),
        sa.Column("roles", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("grants", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("denials", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "managed_departments",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
        ),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("force_change", sa.Boolean(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["department_id"],
            ["department.id"],
            name=op.f("fk_account_department_id_department"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_account")),
        sa.UniqueConstraint("account", name=op.f("uq_account_account")),
        sa.UniqueConstraint("phone", name=op.f("uq_account_phone")),
    )
    op.create_index(
        op.f("ix_account_department_id"), "account", ["department_id"], unique=False
    )
    op.create_table(
        "command_receipt",
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("fingerprint", sa.String(), nullable=False),
        sa.Column("response", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "authorization", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["account.id"], name=op.f("fk_command_receipt_user_id_account")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_command_receipt")),
    )
    op.create_table(
        "import_batch",
        sa.Column("actor_id", sa.String(), nullable=False),
        sa.Column("file_name", sa.String(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.Column("errors", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("failed", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("retry_of", sa.String(), nullable=True),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["actor_id"], ["account.id"], name=op.f("fk_import_batch_actor_id_account")
        ),
        sa.ForeignKeyConstraint(
            ["retry_of"],
            ["import_batch.id"],
            name=op.f("fk_import_batch_retry_of_import_batch"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_import_batch")),
        sa.UniqueConstraint("retry_of", name=op.f("uq_import_batch_retry_of")),
    )
    op.create_table(
        "login_session",
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["account.id"], name=op.f("fk_login_session_user_id_account")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_login_session")),
    )
    op.create_index(
        op.f("ix_login_session_user_id"), "login_session", ["user_id"], unique=False
    )
    op.create_table(
        "patient",
        sa.Column("number", sa.String(), nullable=False),
        sa.Column("department_id", sa.String(), nullable=False),
        sa.Column("doctor_id", sa.String(), nullable=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("phone", sa.String(), nullable=False),
        sa.Column("sex", sa.String(), nullable=False),
        sa.Column("age", sa.Integer(), nullable=False),
        sa.Column("allergies", sa.String(), nullable=False),
        sa.Column("notes", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["department_id"],
            ["department.id"],
            name=op.f("fk_patient_department_id_department"),
        ),
        sa.ForeignKeyConstraint(
            ["doctor_id"], ["account.id"], name=op.f("fk_patient_doctor_id_account")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_patient")),
        sa.UniqueConstraint("number", name=op.f("uq_patient_number")),
    )
    op.create_index(
        op.f("ix_patient_department_id"), "patient", ["department_id"], unique=False
    )
    op.create_index(
        op.f("ix_patient_doctor_id"), "patient", ["doctor_id"], unique=False
    )
    op.create_table(
        "binding",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=True),
        sa.Column("issued_by", sa.String(), nullable=False),
        sa.Column("phone", sa.String(), nullable=False),
        sa.Column("digest", sa.String(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["issued_by"], ["account.id"], name=op.f("fk_binding_issued_by_account")
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"], ["patient.id"], name=op.f("fk_binding_patient_id_patient")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["account.id"], name=op.f("fk_binding_user_id_account")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_binding")),
    )
    op.create_index(
        "one_active_binding_per_record",
        "binding",
        ["patient_id"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
    )
    op.create_index(
        "one_record_per_user",
        "binding",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
    )
    op.create_table(
        "case_sheet",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("doctor_id", sa.String(), nullable=False),
        sa.Column("number", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["doctor_id"], ["account.id"], name=op.f("fk_case_sheet_doctor_id_account")
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_case_sheet_patient_id_patient"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_case_sheet")),
        sa.UniqueConstraint("number", name=op.f("uq_case_sheet_number")),
    )
    op.create_index(
        op.f("ix_case_sheet_patient_id"), "case_sheet", ["patient_id"], unique=False
    )
    op.create_table(
        "examination",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("hospital", sa.String(), nullable=False),
        sa.Column("exam", sa.String(), nullable=False),
        sa.Column("exam_date", sa.Date(), nullable=False),
        sa.Column("recorded_by", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_examination_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["recorded_by"],
            ["account.id"],
            name=op.f("fk_examination_recorded_by_account"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_examination")),
    )
    op.create_index(
        op.f("ix_examination_patient_id"), "examination", ["patient_id"], unique=False
    )
    op.create_table(
        "notice",
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("route", sa.String(), nullable=False),
        sa.Column("patient_id", sa.String(), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["patient_id"], ["patient.id"], name=op.f("fk_notice_patient_id_patient")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["account.id"], name=op.f("fk_notice_user_id_account")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_notice")),
    )
    op.create_index(op.f("ix_notice_user_id"), "notice", ["user_id"], unique=False)
    op.create_table(
        "target",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("identifier", sa.String(), nullable=False),
        sa.Column("label", sa.String(), nullable=False),
        sa.Column("description", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["patient_id"], ["patient.id"], name=op.f("fk_target_patient_id_patient")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_target")),
        sa.UniqueConstraint("identifier", name=op.f("uq_target_identifier")),
    )
    op.create_index(
        op.f("ix_target_patient_id"), "target", ["patient_id"], unique=False
    )
    op.create_table(
        "case_version",
        sa.Column("case_id", sa.String(), nullable=False),
        sa.Column("author_id", sa.String(), nullable=False),
        sa.Column("data", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["author_id"],
            ["account.id"],
            name=op.f("fk_case_version_author_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["case_id"],
            ["case_sheet.id"],
            name=op.f("fk_case_version_case_id_case_sheet"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_case_version")),
        sa.UniqueConstraint(
            "case_id", "version", name=op.f("uq_case_version_case_id_version")
        ),
    )
    op.create_index(
        op.f("ix_case_version_case_id"), "case_version", ["case_id"], unique=False
    )
    op.create_table(
        "followup_round",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("target_id", sa.String(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("case_id", sa.String(), nullable=True),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("result", sa.String(), nullable=False),
        sa.Column("result_under_review", sa.Boolean(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["case_id"],
            ["case_sheet.id"],
            name=op.f("fk_followup_round_case_id_case_sheet"),
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_followup_round_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["target_id"],
            ["target.id"],
            name=op.f("fk_followup_round_target_id_target"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_followup_round")),
        sa.UniqueConstraint(
            "target_id", "sequence", name=op.f("uq_followup_round_target_id_sequence")
        ),
    )
    op.create_index(
        op.f("ix_followup_round_patient_id"),
        "followup_round",
        ["patient_id"],
        unique=False,
    )
    op.create_index(
        "one_open_round",
        "followup_round",
        ["target_id"],
        unique=True,
        postgresql_where=sa.text("status='OPEN'"),
    )
    op.create_table(
        "ledger_coverage",
        sa.Column("target_id", sa.String(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("start", sa.Date(), nullable=False),
        sa.Column("end", sa.Date(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("verified_by", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["target_id"],
            ["target.id"],
            name=op.f("fk_ledger_coverage_target_id_target"),
        ),
        sa.ForeignKeyConstraint(
            ["verified_by"],
            ["account.id"],
            name=op.f("fk_ledger_coverage_verified_by_account"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ledger_coverage")),
    )
    op.create_index(
        op.f("ix_ledger_coverage_target_id"),
        "ledger_coverage",
        ["target_id"],
        unique=False,
    )
    op.create_table(
        "appointment",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("target_id", sa.String(), nullable=False),
        sa.Column("round_id", sa.String(), nullable=True),
        sa.Column("code", sa.String(), nullable=False),
        sa.Column("exam", sa.String(), nullable=False),
        sa.Column("hospital", sa.String(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("slot", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_appointment_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_appointment_round_id_followup_round"),
        ),
        sa.ForeignKeyConstraint(
            ["target_id"], ["target.id"], name=op.f("fk_appointment_target_id_target")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_appointment")),
        sa.UniqueConstraint(
            "patient_id", "code", name=op.f("uq_appointment_patient_id_code")
        ),
    )
    op.create_index(
        op.f("ix_appointment_patient_id"), "appointment", ["patient_id"], unique=False
    )
    op.create_index(
        op.f("ix_appointment_round_id"), "appointment", ["round_id"], unique=False
    )
    op.create_index(
        op.f("ix_appointment_target_id"), "appointment", ["target_id"], unique=False
    )
    op.create_index(
        "one_selected_appointment",
        "appointment",
        ["round_id"],
        unique=True,
        postgresql_where=sa.text("status='BOOKED'"),
    )
    op.create_table(
        "clinical_decision",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("round_id", sa.String(), nullable=True),
        sa.Column("doctor_id", sa.String(), nullable=False),
        sa.Column("decision", sa.String(), nullable=False),
        sa.Column("comment", sa.String(), nullable=False),
        sa.Column(
            "evidence_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["doctor_id"],
            ["account.id"],
            name=op.f("fk_clinical_decision_doctor_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_clinical_decision_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_clinical_decision_round_id_followup_round"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_clinical_decision")),
    )
    op.create_index(
        op.f("ix_clinical_decision_patient_id"),
        "clinical_decision",
        ["patient_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_clinical_decision_round_id"),
        "clinical_decision",
        ["round_id"],
        unique=False,
    )
    op.create_index(
        "single_completion",
        "clinical_decision",
        ["round_id"],
        unique=True,
        postgresql_where=sa.text("decision='CONFIRM_COMPLETE'"),
    )
    op.create_table(
        "report",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("round_id", sa.String(), nullable=True),
        sa.Column("examination_id", sa.String(), nullable=False),
        sa.Column("code", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("check_note", sa.String(), nullable=False),
        sa.Column("author_id", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["author_id"], ["account.id"], name=op.f("fk_report_author_id_account")
        ),
        sa.ForeignKeyConstraint(
            ["examination_id"],
            ["examination.id"],
            name=op.f("fk_report_examination_id_examination"),
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"], ["patient.id"], name=op.f("fk_report_patient_id_patient")
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_report_round_id_followup_round"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report")),
        sa.UniqueConstraint(
            "patient_id", "code", name=op.f("uq_report_patient_id_code")
        ),
    )
    op.create_index(
        op.f("ix_report_patient_id"), "report", ["patient_id"], unique=False
    )
    op.create_index(op.f("ix_report_round_id"), "report", ["round_id"], unique=False)
    op.create_table(
        "attachment",
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("type", sa.String(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("owner_id", sa.String(), nullable=False),
        sa.Column("case_id", sa.String(), nullable=True),
        sa.Column("report_id", sa.String(), nullable=True),
        sa.Column("content", sa.LargeBinary(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("num_nonnulls(case_id,report_id) <= 1"),
        sa.CheckConstraint("size > 0 AND size <= 20971520"),
        sa.ForeignKeyConstraint(
            ["case_id"],
            ["case_sheet.id"],
            name=op.f("fk_attachment_case_id_case_sheet"),
        ),
        sa.ForeignKeyConstraint(
            ["owner_id"], ["account.id"], name=op.f("fk_attachment_owner_id_account")
        ),
        sa.ForeignKeyConstraint(
            ["report_id"], ["report.id"], name=op.f("fk_attachment_report_id_report")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_attachment")),
    )
    op.create_table(
        "report_version",
        sa.Column("report_id", sa.String(), nullable=False),
        sa.Column("previous_version_id", sa.String(), nullable=True),
        sa.Column("parent_id", sa.String(), nullable=True),
        sa.Column("content", sa.String(), nullable=False),
        sa.Column("signed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "target_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False
        ),
        sa.Column("conclusion", sa.String(), nullable=False),
        sa.Column("file_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("author_id", sa.String(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["author_id"],
            ["account.id"],
            name=op.f("fk_report_version_author_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["parent_id"],
            ["report_version.id"],
            name=op.f("fk_report_version_parent_id_report_version"),
        ),
        sa.ForeignKeyConstraint(
            ["previous_version_id"],
            ["report_version.id"],
            name=op.f("fk_report_version_previous_version_id_report_version"),
        ),
        sa.ForeignKeyConstraint(
            ["report_id"],
            ["report.id"],
            name=op.f("fk_report_version_report_id_report"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_report_version")),
        sa.UniqueConstraint(
            "report_id", "version", name=op.f("uq_report_version_report_id_version")
        ),
    )
    op.create_index(
        op.f("ix_report_version_report_id"),
        "report_version",
        ["report_id"],
        unique=False,
    )
    op.create_table(
        "evidence_link",
        sa.Column("report_version_id", sa.String(), nullable=False),
        sa.Column("round_id", sa.String(), nullable=False),
        sa.Column("doctor_id", sa.String(), nullable=False),
        sa.Column("comment", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["doctor_id"],
            ["account.id"],
            name=op.f("fk_evidence_link_doctor_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["report_version_id"],
            ["report_version.id"],
            name=op.f("fk_evidence_link_report_version_id_report_version"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_evidence_link_round_id_followup_round"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_evidence_link")),
        sa.UniqueConstraint(
            "round_id",
            "report_version_id",
            name=op.f("uq_evidence_link_round_id_report_version_id"),
        ),
    )
    op.create_index(
        op.f("ix_evidence_link_report_version_id"),
        "evidence_link",
        ["report_version_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_evidence_link_round_id"), "evidence_link", ["round_id"], unique=False
    )
    op.create_table(
        "plan_version",
        sa.Column("round_id", sa.String(), nullable=False),
        sa.Column("doctor_id", sa.String(), nullable=False),
        sa.Column("previous_id", sa.String(), nullable=True),
        sa.Column("source_version_id", sa.String(), nullable=True),
        sa.Column("exam", sa.String(), nullable=False),
        sa.Column("period", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("requirements", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["doctor_id"],
            ["account.id"],
            name=op.f("fk_plan_version_doctor_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["previous_id"],
            ["plan_version.id"],
            name=op.f("fk_plan_version_previous_id_plan_version"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_plan_version_round_id_followup_round"),
        ),
        sa.ForeignKeyConstraint(
            ["source_version_id"],
            ["report_version.id"],
            name=op.f("fk_plan_version_source_version_id_report_version"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_version")),
    )
    op.create_index(
        op.f("ix_plan_version_round_id"), "plan_version", ["round_id"], unique=False
    )
    op.create_index(
        "one_active_plan",
        "plan_version",
        ["round_id"],
        unique=True,
        postgresql_where=sa.text("status='ACTIVE'"),
    )
    op.create_table(
        "recommendation",
        sa.Column("round_id", sa.String(), nullable=False),
        sa.Column("source_version_id", sa.String(), nullable=False),
        sa.Column("exam", sa.String(), nullable=False),
        sa.Column("period", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("description", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("next_round_id", sa.String(), nullable=True),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["next_round_id"],
            ["followup_round.id"],
            name=op.f("fk_recommendation_next_round_id_followup_round"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_recommendation_round_id_followup_round"),
        ),
        sa.ForeignKeyConstraint(
            ["source_version_id"],
            ["report_version.id"],
            name=op.f("fk_recommendation_source_version_id_report_version"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_recommendation")),
        sa.UniqueConstraint(
            "round_id",
            "source_version_id",
            name=op.f("uq_recommendation_round_id_source_version_id"),
        ),
    )
    op.create_index(
        op.f("ix_recommendation_round_id"), "recommendation", ["round_id"], unique=False
    )
    op.create_table(
        "execution_task",
        sa.Column("round_id", sa.String(), nullable=False),
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("plan_id", sa.String(), nullable=False),
        sa.Column("department_id", sa.String(), nullable=False),
        sa.Column("appointment_id", sa.String(), nullable=True),
        sa.Column("examination_id", sa.String(), nullable=True),
        sa.Column("assigned_id", sa.String(), nullable=True),
        sa.Column("owner_id", sa.String(), nullable=True),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("purpose", sa.String(), nullable=False),
        sa.Column("last_reminder_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resume_review", sa.Boolean(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["appointment_id"],
            ["appointment.id"],
            name=op.f("fk_execution_task_appointment_id_appointment"),
        ),
        sa.ForeignKeyConstraint(
            ["assigned_id"],
            ["account.id"],
            name=op.f("fk_execution_task_assigned_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["department_id"],
            ["department.id"],
            name=op.f("fk_execution_task_department_id_department"),
        ),
        sa.ForeignKeyConstraint(
            ["examination_id"],
            ["examination.id"],
            name=op.f("fk_execution_task_examination_id_examination"),
        ),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["account.id"],
            name=op.f("fk_execution_task_owner_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_execution_task_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["plan_id"],
            ["plan_version.id"],
            name=op.f("fk_execution_task_plan_id_plan_version"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_execution_task_round_id_followup_round"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_execution_task")),
        sa.UniqueConstraint(
            "appointment_id", name=op.f("uq_execution_task_appointment_id")
        ),
    )
    op.create_index(
        op.f("ix_execution_task_assigned_id"),
        "execution_task",
        ["assigned_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_execution_task_owner_id"), "execution_task", ["owner_id"], unique=False
    )
    op.create_index(
        op.f("ix_execution_task_patient_id"),
        "execution_task",
        ["patient_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_execution_task_round_id"), "execution_task", ["round_id"], unique=False
    )
    op.create_index(
        "one_live_task",
        "execution_task",
        ["round_id", "purpose"],
        unique=True,
        postgresql_where=sa.text("status NOT IN ('COMPLETED','CANCELLED')"),
    )
    op.create_table(
        "publication",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("publisher_id", sa.String(), nullable=False),
        sa.Column("case_id", sa.String(), nullable=True),
        sa.Column("case_version_id", sa.String(), nullable=True),
        sa.Column("round_id", sa.String(), nullable=True),
        sa.Column("plan_id", sa.String(), nullable=True),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(case_id IS NOT NULL AND case_version_id IS NOT NULL AND round_id IS NULL AND plan_id IS NULL) OR (case_id IS NULL AND case_version_id IS NULL AND round_id IS NOT NULL AND plan_id IS NOT NULL)"
        ),
        sa.ForeignKeyConstraint(
            ["case_id"],
            ["case_sheet.id"],
            name=op.f("fk_publication_case_id_case_sheet"),
        ),
        sa.ForeignKeyConstraint(
            ["case_version_id"],
            ["case_version.id"],
            name=op.f("fk_publication_case_version_id_case_version"),
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_publication_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["plan_id"],
            ["plan_version.id"],
            name=op.f("fk_publication_plan_id_plan_version"),
        ),
        sa.ForeignKeyConstraint(
            ["publisher_id"],
            ["account.id"],
            name=op.f("fk_publication_publisher_id_account"),
        ),
        sa.ForeignKeyConstraint(
            ["round_id"],
            ["followup_round.id"],
            name=op.f("fk_publication_round_id_followup_round"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_publication")),
    )
    op.create_index(
        op.f("ix_publication_patient_id"), "publication", ["patient_id"], unique=False
    )
    op.create_index(
        "one_public_case",
        "publication",
        ["case_id"],
        unique=True,
        postgresql_where=sa.text("status='PUBLISHED'"),
    )
    op.create_index(
        "one_public_round",
        "publication",
        ["round_id"],
        unique=True,
        postgresql_where=sa.text("status='PUBLISHED'"),
    )
    op.create_table(
        "activity",
        sa.Column("task_id", sa.String(), nullable=False),
        sa.Column("actor_id", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("content", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("report_version_id", sa.String(), nullable=True),
        sa.Column("replies", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["actor_id"], ["account.id"], name=op.f("fk_activity_actor_id_account")
        ),
        sa.ForeignKeyConstraint(
            ["report_version_id"],
            ["report_version.id"],
            name=op.f("fk_activity_report_version_id_report_version"),
        ),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["execution_task.id"],
            name=op.f("fk_activity_task_id_execution_task"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_activity")),
    )
    op.create_index(op.f("ix_activity_task_id"), "activity", ["task_id"], unique=False)
    op.create_index(
        "one_open_request",
        "activity",
        ["task_id"],
        unique=True,
        postgresql_where=sa.text("kind='SUPPLEMENT' AND status='OPEN'"),
    )
    op.create_table(
        "handover",
        sa.Column("task_id", sa.String(), nullable=False),
        sa.Column("from_id", sa.String(), nullable=False),
        sa.Column("to_id", sa.String(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("done", sa.String(), nullable=False),
        sa.Column("remaining", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("response", sa.String(), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["from_id"], ["account.id"], name=op.f("fk_handover_from_id_account")
        ),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["execution_task.id"],
            name=op.f("fk_handover_task_id_execution_task"),
        ),
        sa.ForeignKeyConstraint(
            ["to_id"], ["account.id"], name=op.f("fk_handover_to_id_account")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_handover")),
    )
    op.create_index(op.f("ix_handover_task_id"), "handover", ["task_id"], unique=False)
    op.create_index(
        "one_pending_handover",
        "handover",
        ["task_id"],
        unique=True,
        postgresql_where=sa.text("status='PENDING'"),
    )
    op.create_table(
        "receipt",
        sa.Column("publication_id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["patient_id"], ["patient.id"], name=op.f("fk_receipt_patient_id_patient")
        ),
        sa.ForeignKeyConstraint(
            ["publication_id"],
            ["publication.id"],
            name=op.f("fk_receipt_publication_id_publication"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["account.id"], name=op.f("fk_receipt_user_id_account")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_receipt")),
        sa.UniqueConstraint("publication_id", name=op.f("uq_receipt_publication_id")),
    )
    op.create_table(
        "reschedule",
        sa.Column("task_id", sa.String(), nullable=False),
        sa.Column("appointment_id", sa.String(), nullable=False),
        sa.Column("original_date", sa.Date(), nullable=False),
        sa.Column("desired_date", sa.Date(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("notes", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("response", sa.String(), nullable=False),
        sa.Column("needs_doctor", sa.Boolean(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["appointment_id"],
            ["appointment.id"],
            name=op.f("fk_reschedule_appointment_id_appointment"),
        ),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["execution_task.id"],
            name=op.f("fk_reschedule_task_id_execution_task"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reschedule")),
    )
    op.create_index(
        op.f("ix_reschedule_task_id"), "reschedule", ["task_id"], unique=False
    )
    op.create_index(
        "one_pending_change",
        "reschedule",
        ["appointment_id"],
        unique=True,
        postgresql_where=sa.text("status IN ('PENDING','PROCESSING')"),
    )
    op.create_table(
        "responsibility",
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("task_id", sa.String(), nullable=True),
        sa.Column("valid_from", sa.DateTime(timezone=True), nullable=False),
        sa.Column("valid_to", sa.DateTime(timezone=True), nullable=True),
        sa.Column("changed_by", sa.String(), nullable=False),
        sa.Column("reason", sa.String(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["changed_by"],
            ["account.id"],
            name=op.f("fk_responsibility_changed_by_account"),
        ),
        sa.ForeignKeyConstraint(
            ["patient_id"],
            ["patient.id"],
            name=op.f("fk_responsibility_patient_id_patient"),
        ),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["execution_task.id"],
            name=op.f("fk_responsibility_task_id_execution_task"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["account.id"], name=op.f("fk_responsibility_user_id_account")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_responsibility")),
    )
    op.create_index(
        op.f("ix_responsibility_patient_id"),
        "responsibility",
        ["patient_id"],
        unique=False,
    )
    op.create_index(
        "one_doctor",
        "responsibility",
        ["patient_id"],
        unique=True,
        postgresql_where=sa.text("role='DOCTOR' AND valid_to IS NULL"),
    )
    op.create_index(
        "one_nurse",
        "responsibility",
        ["task_id"],
        unique=True,
        postgresql_where=sa.text("role='NURSE' AND valid_to IS NULL"),
    )


def downgrade():
    raise RuntimeError(
        "Destructive rollback disabled. Restore a verified backup into a separate instance."
    )
