"""Tests a teacher writes, and what each student answered (docs/superpowers/specs/2026-12-31-teacher-tools-design.md).

Revision ID: 0028_teacher_tests
Revises: 0026_teacher_tools
Create Date: 2026-12-31
"""

from __future__ import annotations

from alembic import op

revision = "0028_teacher_tests"
down_revision = "0026_teacher_tools"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS teacher_tests (
            id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            teacher_id    TEXT NOT NULL,
            title         TEXT NOT NULL,
            note          TEXT,
            minutes       INT NOT NULL,
            due_at        TIMESTAMPTZ,
            setup         JSONB NOT NULL,
            questions     JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            sent_at       TIMESTAMPTZ,
            cancelled_at  TIMESTAMPTZ
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_teacher_tests_teacher ON teacher_tests (teacher_id, created_at DESC)"
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS teacher_test_students (
            test_id       UUID NOT NULL REFERENCES teacher_tests(id) ON DELETE CASCADE,
            student_id    TEXT NOT NULL,
            questions     JSONB,
            started_at    TIMESTAMPTZ,
            submitted_at  TIMESTAMPTZ,
            answers       JSONB NOT NULL DEFAULT '{}'::jsonb,
            suggestions   JSONB NOT NULL DEFAULT '{}'::jsonb,
            marks         JSONB,
            checked_at    TIMESTAMPTZ,
            released_at   TIMESTAMPTZ,
            attempt_id    UUID,
            PRIMARY KEY (test_id, student_id)
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_teacher_test_students_student ON teacher_test_students (student_id)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS teacher_test_students")
    op.execute("DROP TABLE IF EXISTS teacher_tests")
