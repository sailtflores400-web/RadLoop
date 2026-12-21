"""Keep a feedback scope and a nurse's immutable submission on the task thread."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("activity", sa.Column("dispute", sa.String()))
    op.add_column("activity", sa.Column("submission", postgresql.JSONB()))
    # Only the old registration form's exact envelope carries a category.
    # A report number in free text is not a version reference.
    op.execute("""
        UPDATE activity AS a SET dispute = CASE
            WHEN a.content LIKE '【医院或检查日期有误】%' THEN 'EXAM'
            ELSE 'TASK' END
        FROM execution_task t JOIN examination e ON t.examination_id = e.id
        WHERE a.task_id = t.id AND a.kind = 'FEEDBACK'
          AND a.content LIKE ANY (ARRAY[
             '【医院或检查日期有误】登记检查日 ' || e.exam_date || '。%',
             '【报告或附件传错】登记检查日 ' || e.exam_date || '。%',
             '【关联了其他任务】登记检查日 ' || e.exam_date || '。%',
             '【可能重复登记】登记检查日 ' || e.exam_date || '。%'
          ])
        """)


def downgrade():
    op.drop_column("activity", "submission")
    op.drop_column("activity", "dispute")
