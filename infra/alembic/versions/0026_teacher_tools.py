"""Classes a teacher makes, and the tasks they give (docs/superpowers/specs/2026-12-31-teacher-tools-design.md).

Revision ID: 0026_teacher_tools
Revises: 0025_catch_up_live
Create Date: 2026-12-31
"""

from __future__ import annotations

from alembic import op

revision = "0026_teacher_tools"
down_revision = "0025_catch_up_live"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS teacher_classes (
            id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            teacher_id  TEXT NOT NULL,
            name        TEXT NOT NULL,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_teacher_classes_teacher ON teacher_classes (teacher_id)"
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS teacher_class_members (
            class_id    UUID NOT NULL REFERENCES teacher_classes(id) ON DELETE CASCADE,
            student_id  TEXT NOT NULL,
            PRIMARY KEY (class_id, student_id)
        )
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS teacher_tasks (
            id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            teacher_id    TEXT NOT NULL,
            kind          TEXT NOT NULL CHECK (kind IN ('lesson', 'practice', 'own')),
            concept_id    TEXT,
            items         INT,
            title         TEXT,
            note          TEXT,
            due_at        TIMESTAMPTZ,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            cancelled_at  TIMESTAMPTZ
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_teacher_tasks_teacher ON teacher_tasks (teacher_id, created_at DESC)"
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS teacher_task_students (
            task_id      UUID NOT NULL REFERENCES teacher_tasks(id) ON DELETE CASCADE,
            student_id   TEXT NOT NULL,
            session_ids  UUID[] NOT NULL DEFAULT '{}',
            answer       TEXT,
            done_at      TIMESTAMPTZ,
            reply        TEXT,
            replied_at   TIMESTAMPTZ,
            PRIMARY KEY (task_id, student_id)
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_teacher_task_students_student ON teacher_task_students (student_id)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS teacher_task_students")
    op.execute("DROP TABLE IF EXISTS teacher_tasks")
    op.execute("DROP TABLE IF EXISTS teacher_class_members")
    op.execute("DROP TABLE IF EXISTS teacher_classes")
