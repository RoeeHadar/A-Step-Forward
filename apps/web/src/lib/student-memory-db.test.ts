/** Runs the real queries on an in-memory Postgres with made-up students. */
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return { pg: null as unknown as PGlite, failNext: '' };
});
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => {
    const run = async (on: Pick<PGlite, 'query'>, q: string, values: unknown[]) => {
      if (db.failNext && q.includes(db.failNext)) {
        db.failNext = '';
        throw new Error('made-up failure');
      }
      return (await on.query(q, values)).rows;
    };
    // Runs when awaited, or inside `transaction`, as the real driver does.
    const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.reduce((a, s, i) => `${a}$${i}${s}`);
      return {
        q,
        values,
        then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) =>
          run(db.pg, q, values).then(ok, no),
        catch: (no: (e: unknown) => unknown) => run(db.pg, q, values).catch(no),
      };
    };
    return Object.assign(sql, {
      transaction: (queries: Array<{ q: string; values: unknown[] }>) =>
        db.pg.transaction(async (tx) => {
          for (const x of queries) await run(tx as unknown as PGlite, x.q, x.values);
        }),
    });
  },
}));

import { loadChatMemory } from './chat-memory-load';
import { logger } from './logger';
import { appendLearnerPersonaLine, getLearnerMemorySnapshot, persistConsolidationResult, supersedeAgentNote } from './neon-db';

const NOTE = '00000000-0000-4000-8000-000000000001';
const persona = async (id: string) =>
  (await db.pg.query<{ t: string }>('SELECT learner_persona t FROM learner_profiles WHERE learner_id=$1', [id])).rows[0]!.t;

beforeAll(async () => {
  // Brings the exam catalogue with it; the first load takes seconds on a busy machine.
  await import('./student-picture-load');
  db.pg = new PGlite();
  await db.pg.exec(`
    CREATE TABLE learner_profiles (learner_id text, learner_persona text,
      learner_persona_updated_at timestamptz, updated_at timestamptz);
    CREATE TABLE learner_agent_notes (id uuid, learner_id text, archived_at timestamptz, superseded_by uuid);
    CREATE TABLE chat_turns (learner_id text, role text, content text, session_id text, created_at timestamptz);
  `);
}, 30_000);

beforeEach(async () => {
  await db.pg.exec(`
    DELETE FROM learner_profiles; DELETE FROM learner_agent_notes; DELETE FROM chat_turns;
    INSERT INTO learner_profiles VALUES ('noa', E'## שלי\\n- דוגמה קודם'), ('dan', 'של דן');
    INSERT INTO learner_agent_notes VALUES ('${NOTE}', 'noa');
    INSERT INTO chat_turns VALUES
      ('noa','user','מה זה נגזרת?','old', now() - interval '2 days'),
      ('noa','assistant','מה זה אינטגרל?','old', now() - interval '2 days'),
      ('noa','user','מה זה לוגריתם?','open', now()),
      ('dan','user','מה זה אינטגרל?','d', now());
  `);
});

describe('appendLearnerPersonaLine', () => {
  it("adds to this student's text only", async () => {
    await appendLearnerPersonaLine('noa', 'מה ביקשתי לזכור', 'תשובות קצרות');
    expect(await persona('noa')).toBe('## מה ביקשתי לזכור\n- תשובות קצרות\n\n## שלי\n- דוגמה קודם');
    expect(await persona('dan')).toBe('של דן');
  });

  it('keeps every line when five are saved at the same moment', async () => {
    const lines = ['ראשונה', 'שנייה', 'שלישית', 'רביעית', 'חמישית'];
    await Promise.all(lines.map((l) => appendLearnerPersonaLine('noa', 'תצפיות אחרונות', l)));
    const text = await persona('noa');
    for (const l of [...lines, 'דוגמה קודם']) expect(text).toContain(l);
  });

  it('does not replace the text when it could not be read', async () => {
    db.failNext = 'SELECT learner_persona';
    await expect(appendLearnerPersonaLine('noa', 'x', 'שורה')).rejects.toThrow('made-up failure');
    expect(await persona('noa')).toBe('## שלי\n- דוגמה קודם');
  });
});

describe('persistConsolidationResult', () => {
  const read = '## שלי\n- דוגמה קודם';
  it('saves a rewrite of the text as it is now', async () => {
    expect(await persistConsolidationResult('noa', read, 'חדש', [NOTE])).toEqual({ ok: true });
    expect(await persona('noa')).toBe('חדש');
    expect(await persona('dan')).toBe('של דן');
  });

  it.each([
    ['a request was saved meanwhile', read, true],
    ['the text could not be read', '', false],
  ])('saves nothing when %s', async (_name, readText, added) => {
    if (added) await appendLearnerPersonaLine('noa', 'מה ביקשתי לזכור', 'להתחיל מדוגמה');
    const before = await persona('noa');
    expect(await persistConsolidationResult('noa', readText, 'חדש', [NOTE])).toMatchObject({ ok: false });
    expect(await persona('noa')).toBe(before);
    expect((await db.pg.query('SELECT archived_at FROM learner_agent_notes')).rows).toEqual([{ archived_at: null }]);
  });
});

describe('supersedeAgentNote', () => {
  const state = async () => (await db.pg.query('SELECT archived_at, superseded_by FROM learner_agent_notes')).rows[0];
  it.each([null, NOTE])("leaves another student's note alone (by %s)", async (by) => {
    await supersedeAgentNote('dan', NOTE, by);
    expect(await state()).toEqual({ archived_at: null, superseded_by: null });
  });
  it("archives the student's own note", async () => {
    await supersedeAgentNote('noa', NOTE, null);
    expect(await state()).toMatchObject({ archived_at: expect.any(Date) });
  });
});

describe('loadChatMemory', () => {
  it("reads this student's own messages, without the open chat", async () => {
    const m = await loadChatMemory('noa', { currentSessionId: 'open' });
    expect(m!.topics).toHaveLength(1);
    expect(m!.topics[0]!.conceptId).toMatch(/deriv/);
  });

  it('answers null when it cannot read, and logs no message text', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined as never);
    db.failNext = 'chat_turns';
    expect(await loadChatMemory('noa')).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('נגזרת');
    warn.mockRestore();
  });
});

describe('weak and strong topics on the memory page', () => {
  it('come from graded answers, never from a sign-up guess', async () => {
    await db.pg.exec(`
      ALTER TABLE learner_profiles ADD COLUMN subjects text[], ADD COLUMN points_group text,
        ADD COLUMN personality_profile jsonb;
      UPDATE learner_profiles SET subjects = '{math}', points_group = '5pt',
        personality_profile = '{"goal_key":"bagrut_math_5"}';
      ALTER TABLE learner_agent_notes ADD COLUMN agent text, ADD COLUMN kind text, ADD COLUMN content text,
        ADD COLUMN importance int, ADD COLUMN related_concept_id text, ADD COLUMN created_at timestamptz;
      ALTER TABLE chat_turns ADD COLUMN agent text;
      CREATE TABLE concept_mastery (learner_id text, concept_id text, score float, data_points int, last_activity timestamptz);
      CREATE TABLE practice_sessions (user_id text, attempted int, attempt_log jsonb,
        created_at timestamptz DEFAULT now(), ended_at timestamptz);
      CREATE TABLE test_attempts (learner_id text, kind text, quiz_id text, answers jsonb, questions jsonb, item_scores jsonb, grading_status text, created_at timestamptz);
      INSERT INTO concept_mastery VALUES ('noa','sequences_geometric',0.1,1,now()), ('noa','logarithms',0.9,4,now());
      INSERT INTO practice_sessions (user_id, attempted, attempt_log) VALUES ('noa', 4,
        '[{"concept_id":"logarithms","correct":false},{"concept_id":"logarithms","correct":true},
          {"concept_id":"logarithms","correct":false},{"concept_id":"logarithms","correct":false}]');
    `);
    const snapshot = await getLearnerMemorySnapshot('noa');
    expect(snapshot.weakConcepts).toEqual([{ concept_id: 'logarithms', score: 0.25, recent: 4, right: 1 }]);
    expect(snapshot.strongConcepts).toEqual([]);
  });
});
