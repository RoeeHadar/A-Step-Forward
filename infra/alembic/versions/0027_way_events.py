"""What shows how a student understands and solves best.

One row for each first answer, for what the student said about themselves, and
for the way their teacher chose. The practice and test answers stay where they are.

Revision ID: 0027_way_events
Revises: 0028_teacher_tests
Create Date: 2026-12-31
"""

from __future__ import annotations

from alembic import op

revision = "0027_way_events"
# 0028 went live first. The number is only a name: this one runs after it.
down_revision = "0028_teacher_tests"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS learner_way_events (
            learner_id  TEXT NOT NULL,
            item_key    TEXT NOT NULL,
            kind        TEXT NOT NULL
                CHECK (kind IN ('understand', 'solve', 'strong', 'weak', 'clearer', 'teacher')),
            way         TEXT NOT NULL
                CHECK (way IN ('graph', 'drawing', 'life', 'numbers', 'words')),
            concept_id  TEXT,
            correct     BOOLEAN,
            teacher_id  TEXT,
            reason      TEXT,
            at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (learner_id, item_key)
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS learner_way_events")
