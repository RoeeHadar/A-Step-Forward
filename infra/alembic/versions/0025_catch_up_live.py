"""Give the live database what migrations 0007 to 0014 should have made there.

"Check live schema" (Dec 30, 2026) found that the live database lacks nine tables,
four columns and some keys, because those migrations never ran there. On a database
that ran them, every statement here finds nothing to do. No row is deleted, and
0016's rewrite of diagnostic_items.points_levels is deliberately not repeated: it
matches words ('%ratio%' also matches "integration") and would overwrite the levels
that scripts/seed-diagnostic-from-lessons.mjs writes from the knowledge graph.

Revision ID: 0025_catch_up_live
Revises: 0024_kg_chunks_rag
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op

revision = "0025_catch_up_live"
down_revision = "0024_kg_chunks_rag"
branch_labels = None
depends_on = None

# Copied unchanged from the migrations named above each group.
MISSING_TABLES = [
    # 0007
    """
    CREATE TABLE IF NOT EXISTS memory_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        learner_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        content TEXT NOT NULL,
        event_type TEXT NOT NULL DEFAULT 'chat_turn',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    """,
    """
    CREATE INDEX IF NOT EXISTS idx_memory_events_learner_id
    ON memory_events(learner_id)
    """,
    # 0008
    """
    CREATE TABLE IF NOT EXISTS content_sections (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        subject TEXT NOT NULL,
        grade TEXT,
        source_file TEXT NOT NULL,
        chunk_index INT NOT NULL,
        title TEXT NOT NULL,
        title_en TEXT,
        body_md TEXT NOT NULL,
        body_html TEXT,
        page_start INT,
        page_end INT,
        tier TEXT NOT NULL DEFAULT 'free',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (subject, source_file, chunk_index)
    )
    """,
    """
    CREATE INDEX IF NOT EXISTS idx_content_sections_subject
    ON content_sections(subject)
    """,
    """
    CREATE TABLE IF NOT EXISTS bagrut_exams (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        subject TEXT NOT NULL,
        exam_type TEXT NOT NULL,
        year INT,
        source_file TEXT NOT NULL,
        display_name TEXT NOT NULL,
        file_url TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (subject, source_file)
    )
    """,
    """
    CREATE INDEX IF NOT EXISTS idx_bagrut_exams_subject
    ON bagrut_exams(subject)
    """,
    """
    CREATE TABLE IF NOT EXISTS content_ingest_status (
        id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        last_ingest_at TIMESTAMPTZ,
        failed_files JSONB DEFAULT '[]'::jsonb
    )
    """,
    """
    INSERT INTO content_ingest_status (id) VALUES (1)
    ON CONFLICT (id) DO NOTHING
    """,
    # 0009
    """
    CREATE TABLE IF NOT EXISTS bookings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT,
        date DATE NOT NULL,
        time TIME NOT NULL,
        duration_h NUMERIC(3,1) NOT NULL,
        subject TEXT NOT NULL,
        notes TEXT,
        price_ils INT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ DEFAULT NOW()
    )
    """,
    # 0010
    """
    CREATE TABLE IF NOT EXISTS weekly_quizzes (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        week_id       UUID NOT NULL REFERENCES plan_weeks(id) ON DELETE CASCADE,
        learner_id    TEXT NOT NULL,
        items         JSONB NOT NULL,
        time_limit_s  INT NOT NULL DEFAULT 1800,
        started_at    TIMESTAMPTZ,
        submitted_at  TIMESTAMPTZ,
        score         NUMERIC(5,4),
        per_topic     JSONB,
        status        TEXT NOT NULL DEFAULT 'pending'
    )
    """,
    # 0011
    """
    CREATE TABLE IF NOT EXISTS external_resources (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        subject      TEXT NOT NULL,
        concept_id   TEXT,
        title        TEXT NOT NULL,
        url          TEXT NOT NULL,
        source       TEXT NOT NULL,
        language     TEXT NOT NULL DEFAULT 'en',
        description  TEXT,
        sort_order   INT NOT NULL DEFAULT 0,
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (subject, url)
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_external_resources_subject ON external_resources (subject)",
    # 0012
    """
    CREATE TABLE IF NOT EXISTS concept_explanations (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        concept_id  TEXT NOT NULL,
        language    TEXT NOT NULL,
        title       TEXT NOT NULL,
        body_md     TEXT NOT NULL,
        body_html   TEXT,
        summary     TEXT,
        image_url   TEXT,
        source      TEXT NOT NULL,
        source_url  TEXT NOT NULL,
        source_lang TEXT NOT NULL,
        license     TEXT NOT NULL,
        attribution TEXT NOT NULL,
        fetched_at  TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (concept_id, language, source)
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_concept_explanations_concept ON concept_explanations (concept_id)",
    "CREATE INDEX IF NOT EXISTS ix_concept_explanations_lang ON concept_explanations (language)",
    # 0014
    """
    CREATE TABLE IF NOT EXISTS kg_edges (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        src_concept  TEXT NOT NULL,
        dst_concept  TEXT NOT NULL,
        relation     TEXT NOT NULL DEFAULT 'prereq',
        weight       REAL NOT NULL DEFAULT 1.0,
        note         TEXT,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (src_concept, dst_concept, relation)
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_kg_edges_src ON kg_edges (src_concept)",
    "CREATE INDEX IF NOT EXISTS ix_kg_edges_dst ON kg_edges (dst_concept)",
]

SMALL_REPAIRS = [
    # skill_atoms: columns, link and rule from 0014
    """
    ALTER TABLE skill_atoms
        ADD COLUMN IF NOT EXISTS parent_atom TEXT
            REFERENCES skill_atoms(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS display_en TEXT,
        ADD COLUMN IF NOT EXISTS display_he TEXT,
        ADD COLUMN IF NOT EXISTS description TEXT
    """,
    "UPDATE skill_atoms SET created_at = NOW() WHERE created_at IS NULL",
    "ALTER TABLE skill_atoms ALTER COLUMN created_at SET NOT NULL",
    "CREATE INDEX IF NOT EXISTS ix_skill_atoms_subject ON skill_atoms (subject)",
    # lesson_skill_atoms: one row per lesson, atom AND role, as in 0014
    """
    DO $$
    DECLARE k record;
    BEGIN
        FOR k IN
            SELECT c.conname FROM pg_constraint c
            WHERE c.conrelid = 'lesson_skill_atoms'::regclass AND c.contype IN ('p', 'u')
              AND NOT EXISTS (
                SELECT 1 FROM pg_attribute a
                WHERE a.attrelid = c.conrelid AND a.attname = 'role' AND a.attnum = ANY (c.conkey))
        LOOP
            EXECUTE format('ALTER TABLE lesson_skill_atoms DROP CONSTRAINT %I', k.conname);
        END LOOP;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint
                       WHERE conrelid = 'lesson_skill_atoms'::regclass AND contype = 'p') THEN
            ALTER TABLE lesson_skill_atoms ADD PRIMARY KEY (lesson_id, skill_atom, role);
        END IF;
        FOR k IN
            SELECT c.conname FROM pg_constraint c
            WHERE c.conrelid = 'lesson_skill_atoms'::regclass AND c.contype = 'f'
              AND c.confrelid = 'skill_atoms'::regclass AND c.confdeltype <> 'c'
        LOOP
            EXECUTE format('ALTER TABLE lesson_skill_atoms DROP CONSTRAINT %I', k.conname);
            ALTER TABLE lesson_skill_atoms ADD FOREIGN KEY (skill_atom)
                REFERENCES skill_atoms(id) ON DELETE CASCADE;
        END LOOP;
    END $$
    """,
    "CREATE INDEX IF NOT EXISTS ix_lesson_skill_atoms_lesson ON lesson_skill_atoms (lesson_id)",
    "CREATE INDEX IF NOT EXISTS ix_lesson_skill_atoms_atom ON lesson_skill_atoms (skill_atom)",
    # lesson_questions: one question per place in a lesson, from 0013
    """
    DO $$
    BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM pg_index
            WHERE indrelid = 'lesson_questions'::regclass AND indisunique
              AND pg_get_indexdef(indexrelid) LIKE '%(lesson_id, ord)'
        ) THEN
            ALTER TABLE lesson_questions ADD UNIQUE (lesson_id, ord);
        END IF;
    END $$
    """,
    # concept_mastery and skill_practice, from 0010 and 0013
    """
    DO $$
    BEGIN
        IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
            WHERE attrelid = 'concept_mastery'::regclass AND attname = 'score') <> 'numeric(5,4)'
        THEN
            ALTER TABLE concept_mastery ALTER COLUMN score TYPE NUMERIC(5,4);
        END IF;
    END $$
    """,
    "ALTER TABLE concept_mastery ALTER COLUMN last_activity SET DEFAULT NOW()",
    "ALTER TABLE skill_practice ALTER COLUMN last_practiced SET DEFAULT NOW()",
    """
    CREATE INDEX IF NOT EXISTS ix_skill_practice_learner
    ON skill_practice (learner_id, last_practiced DESC)
    """,
    # learner_agent_notes, from 0015
    """
    CREATE INDEX IF NOT EXISTS ix_lan_learner_agent_importance
    ON learner_agent_notes (learner_id, agent, importance DESC, created_at DESC)
    WHERE archived_at IS NULL AND superseded_by IS NULL
    """,
]


def upgrade() -> None:
    # Give up quickly instead of making the site wait behind a lock.
    op.execute("SET LOCAL lock_timeout = '5s'")
    for statement in MISSING_TABLES + SMALL_REPAIRS:
        op.execute(statement)


def downgrade() -> None:
    """Nothing to undo: everything here belongs to migrations 0007 to 0015."""
