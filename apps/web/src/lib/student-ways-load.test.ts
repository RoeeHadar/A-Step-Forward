/**
 * The real queries on an in-process Postgres, with the new table exactly as
 * migration 0027 makes it. Replaced: only the database connection.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return { pg: null as unknown as PGlite };
});
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon:
    () =>
    async (strings: TemplateStringsArray, ...values: unknown[]) =>
      (await h.pg.query(strings.reduce((q, s, i) => `${q}$${i}${s}`), values)).rows,
}));

import { ensureSocialTables } from './social-db';
import { loadStudentWays, recordWays, setTeacherWay } from './student-ways-load';
import { ensureTestAttemptsTable } from './test-attempts';

const upgradeSql = fs
  .readFileSync(
    path.resolve(__dirname, '../../../../infra/alembic/versions/0027_way_events.py'),
    'utf8',
  )
  .split('def downgrade')[0]!
  .match(/op\.execute\(\s*"""([\s\S]*?)"""/)![1]!;

const load = async (id: string) => (await loadStudentWays([id])).get(id)!;
const attempt = (over: object = {}) => ({
  concept_id: 'word_problems',
  correct: true,
  gave_up: false,
  hints_used: 0,
  question_id: 'q1',
  stem_en: 'A car travels at $60$ km/h for $3$ hours. How far?',
  at: '2026-12-30T10:00:00Z',
  ...over,
});
const practise = (user: string, log: object[]) =>
  h.pg.query(
    `INSERT INTO practice_sessions (user_id, attempt_log, attempted) VALUES ($1, $2::jsonb, 1)`,
    [user, JSON.stringify(log)],
  );

beforeAll(async () => {
  h.pg = new PGlite();
  await h.pg.exec(`CREATE TABLE practice_sessions (id uuid DEFAULT gen_random_uuid(), user_id text,
    attempt_log jsonb, attempted int, created_at timestamptz DEFAULT now(), ended_at timestamptz);`);
  await ensureSocialTables();
  await ensureTestAttemptsTable();
  for (const [id, role] of [
    ['teacher', 'educator'],
    ['noa', 'learner'],
    ['pending', 'learner'],
  ])
    await h.pg.query(
      `INSERT INTO app_users (clerk_user_id, role, username, real_name, profile_complete)
       VALUES ($1, $2, $1, $1, true)`,
      [id, role],
    );
});
beforeEach(async () => {
  await h.pg.exec(`DROP TABLE IF EXISTS learner_way_events; ${upgradeSql};
    DELETE FROM practice_sessions; DELETE FROM test_attempts; DELETE FROM teacher_student_links;
    INSERT INTO teacher_student_links (teacher_id, student_id, status, initiated_by) VALUES
      ('teacher', 'noa', 'accepted', 'teacher'), ('teacher', 'pending', 'pending', 'teacher');`);
});

describe('loadStudentWays', () => {
  it('has an entry, with nothing claimed, for a student without any answers', async () => {
    const all = await loadStudentWays(['noa', 'dan']);
    expect([...all.keys()]).toEqual(['noa', 'dan']);
    expect(all.get('dan')).toMatchObject({
      understand: { sure: 'none' },
      solve: { sure: 'none' },
      teacher: null,
      evidence: [],
    });
  });

  it('still reads practice before the new table exists', async () => {
    await h.pg.exec('DROP TABLE learner_way_events');
    await practise('noa', [attempt()]);
    expect((await load('noa')).solve.byWay.numbers).toMatchObject({ answers: 1, right: 1 });
  });

  it('keeps only the first answer on a question, and never mixes up students', async () => {
    await practise('noa', [
      attempt({ correct: false }),
      attempt({ at: '2026-12-30T11:00:00Z' }),
      attempt({ question_id: 'q2' }),
    ]);
    await practise('dan', [attempt({ question_id: 'q3' })]);
    const all = await loadStudentWays(['noa', 'dan']);
    expect(all.get('noa')!.solve.byWay.numbers).toMatchObject({ answers: 2, right: 1 });
    expect(all.get('dan')!.solve.byWay.numbers).toMatchObject({ answers: 1, right: 1 });
  });

  it.each([
    ['with a hint is not solved alone', { hints_used: 1 }, { answers: 1, right: 0 }],
    ['after giving up is not solved', { gave_up: true }, { answers: 1, right: 0 }],
    ['nobody checked says nothing', { ungraded: true }, undefined],
    ['with the solved example on screen says nothing', { example_shown: true }, undefined],
    ['the student did right after a mistake says nothing', { step: 'repair' }, undefined],
  ])('an answer %s', async (_, over, expected) => {
    await practise('noa', [attempt(over)]);
    const got = (await load('noa')).solve.byWay.numbers;
    if (expected) expect(got).toMatchObject(expected);
    else expect(got).toBeUndefined();
  });

  it('reads checked tests by the text of the question, and not tests that wait for a check', async () => {
    const add = (status: string) =>
      h.pg.query(
        `INSERT INTO test_attempts (learner_id, kind, score, per_topic, weak_concepts, questions, answers, item_scores, grading_status)
         VALUES ('noa', 'custom', 0, '{}', '{}', $1::jsonb, '[]', '{"a": 1, "b": 0}', $2)`,
        [
          JSON.stringify([
            { id: 'a', topic: 'quadrilaterals', stem: 'שטח מלבן שצלעותיו $4$ ו-$6$?' },
            { id: 'b', topic: 'limits', stem: 'הסבירו במילים מהו גבול.' },
          ]),
          status,
        ],
      );
    await add('pending');
    expect((await load('noa')).evidence).toEqual([]);
    await add('complete');
    const { solve, evidence } = await load('noa');
    expect(solve.byWay).toMatchObject({
      drawing: { answers: 1, right: 1 },
      words: { answers: 1, right: 0 },
    });
    expect(evidence.map((e) => e.source)).toEqual(['test', 'test']);
  });

  it('uses what the student said for both, and gives no text of the student', async () => {
    await recordWays('noa', [
      { key: 'first:strong', kind: 'strong', way: 'drawing' },
      { key: 'first:weak', kind: 'weak', way: 'words' },
      { key: 'first:clearer', kind: 'clearer', way: 'graph' },
      { key: 'lesson:limits:2', kind: 'understand', way: 'graph', conceptId: 'limits', correct: true },
      { key: 'first:solve:life', kind: 'solve', way: 'life', correct: false },
    ]);
    const ways = await load('noa');
    expect(ways.understand.main).toBe('graph');
    expect(ways.solve.main).toBe('drawing');
    expect(ways.evidence).toHaveLength(7);
    expect(ways.evidence.find((e) => e.source === 'lesson')).toMatchObject({
      about: 'understand', way: 'graph', conceptId: 'limits', right: true,
    });
    expect(Object.keys(ways.evidence[0]!).sort()).toEqual(
      ['about', 'at', 'conceptId', 'right', 'source', 'way'],
    );
  });

  it('keeps the first answer when the same one is sent again', async () => {
    const row = { key: 'lesson:limits:2', kind: 'understand', way: 'graph' } as const;
    await recordWays('noa', [{ ...row, correct: false }]);
    await recordWays('noa', [{ ...row, correct: true }]);
    expect((await load('noa')).understand.byWay.graph).toMatchObject({ answers: 1, right: 0 });
  });
});

describe('setTeacherWay', () => {
  it('leaves the answers counting and says if they agree', async () => {
    await recordWays('noa', [
      ...Array.from({ length: 8 }, (_, i) => ({ key: `g${i}`, kind: 'understand', way: 'graph', correct: true }) as const),
      ...Array.from({ length: 8 }, (_, i) => ({ key: `w${i}`, kind: 'understand', way: 'words', correct: false }) as const),
    ]);
    expect(await setTeacherWay('teacher', 'noa', 'words', ' explains well in class ')).toBe(true);
    expect(await load('noa')).toMatchObject({
      understand: { main: 'graph', sure: 'known' },
      teacher: { way: 'words', reason: 'explains well in class', agrees: false },
    });
    await setTeacherWay('teacher', 'noa', 'graph', 'changed my mind');
    expect((await load('noa')).teacher).toMatchObject({ way: 'graph', agrees: true });
    expect(await setTeacherWay('teacher', 'noa', null, '')).toBe(true);
    expect((await load('noa')).teacher).toBeNull();
  });

  it('does not say if the answers agree while they are only a guess', async () => {
    await setTeacherWay('teacher', 'noa', 'words', 'x');
    expect((await load('noa')).teacher!.agrees).toBeNull();
  });

  it('is only for the teacher this student accepted, and ends with the connection', async () => {
    expect(await setTeacherWay('teacher', 'pending', 'words', 'x')).toBe(false);
    expect(await setTeacherWay('other', 'noa', 'words', 'x')).toBe(false);
    expect((await h.pg.query('SELECT * FROM learner_way_events')).rows).toEqual([]);

    await setTeacherWay('teacher', 'noa', 'words', 'x');
    expect(await setTeacherWay('other', 'noa', null, '')).toBe(false);
    expect((await load('noa')).teacher).not.toBeNull();
    await h.pg.exec(`DELETE FROM teacher_student_links`);
    expect((await load('noa')).teacher).toBeNull();
  });
});
