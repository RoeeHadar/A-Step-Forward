/**
 * What a teacher sees and sets about how a student learns best, through the real
 * route and queries, on an in-process Postgres with the table as migration 0027
 * makes it. Replaced: the database connection and who is signed in.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return { pg: null as unknown as PGlite, user: null as string | null };
});
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon:
    () =>
    async (strings: TemplateStringsArray, ...values: unknown[]) =>
      (
        await h.pg.query(
          strings.reduce((q, s, i) => `${q}$${i}${s}`),
          values,
        )
      ).rows,
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: h.user }) }));

import { DELETE as takeBack, PUT } from '@/app/api/educator/students/[studentId]/way/route';
import { ensureSocialTables } from './social-db';
import { loadStudentWays, recordWays, type WayEvent } from './student-ways-load';
import { ensureTestAttemptsTable } from './test-attempts';
import { waysView } from './teacher-ways-view';

const upgradeSql = [
  ...fs
    .readFileSync(
      path.resolve(__dirname, '../../../../infra/alembic/versions/0027_way_events.py'),
      'utf8',
    )
    .split('def downgrade')[0]!
    .matchAll(/op\.execute\(\s*("""|")([\s\S]*?)\1\s*\)/g),
]
  .map((m) => m[2]!)
  .join(';\n');

const at = (studentId: string) => ({ params: Promise.resolve({ studentId }) });
const suggest = async (user: string, body: object) => {
  h.user = user;
  const req = new Request('http://test', { method: 'PUT', body: JSON.stringify(body) });
  return (await PUT(req, at('noa'))).status;
};
const view = async () => waysView((await loadStudentWays(['noa'])).get('noa')!);
const reason = 'Solved three problems on the board from a sketch';

let schema: Blob;
beforeEach(async () => {
  // A new database for each test, from one made once.
  if (!schema) {
    h.pg = new PGlite();
    await ensureSocialTables();
    await h.pg.exec(upgradeSql);
    await h.pg.exec(`
      INSERT INTO app_users (clerk_user_id, role, username, real_name, profile_complete) VALUES
        ('teacher', 'educator', 'teacher', 'teacher', true),
        ('other-teacher', 'educator', 'other-teacher', 'other-teacher', true),
        ('noa', 'learner', 'noa', 'noa', true);
      INSERT INTO teacher_student_links (teacher_id, student_id, status, initiated_by) VALUES
        ('teacher', 'noa', 'accepted', 'teacher');
    `);
    schema = await h.pg.dumpDataDir('none');
  }
  h.pg = new PGlite({ loadDataDir: schema });
});

const answers = (way: WayEvent['way'], right: number, wrong: number): WayEvent[] =>
  Array.from({ length: right + wrong }, (_, i) => ({
    key: `lesson:${way}:${i}`,
    kind: 'understand',
    way,
    conceptId: 'logarithms',
    correct: i < right,
  }));

it('starts with nothing, and shows what the answers and the student say', async () => {
  const empty = await view();
  expect(empty).toMatchObject({ total: 0, mine: null });
  expect(empty.understand).toEqual({ sure: 'none', main: null, second: null, counts: [] });

  await recordWays('noa', [...answers('graph', 12, 0), ...answers('numbers', 2, 10)]);
  await recordWays('noa', [
    { key: 'first:weak', kind: 'weak', way: 'words' },
    { key: 'first:strong', kind: 'strong', way: 'life' },
    { key: 'first:clearer', kind: 'clearer', way: 'life' },
  ]);
  const full = await view();
  expect(full.understand).toMatchObject({
    sure: 'known',
    main: { en: 'Graphical' },
    counts: [
      { id: 'graph', answers: 12, right: 12 },
      { id: 'numbers', answers: 12, right: 2 },
    ],
  });
  // Said once, so it is listed once, though it counts for understanding and solving.
  expect(full.total).toBe(27);
  const said = full.latest.filter((e) => e.source.en === 'First questions');
  expect(said.map((e) => [e.way.en, e.what.en]).sort()).toEqual([
    ['Relational', 'said they are at home with how quantities are connected'],
    ['Relational', 'this explanation was clearer'],
    ['Verbal', 'said they find it hard: reading and explaining in words'],
  ]);
  expect(full.latest).toHaveLength(15);
  expect(full.solve.counts).toEqual([]);
});

it('does not call help in practice, or part of the points in a test, a wrong answer', async () => {
  await ensureTestAttemptsTable();
  await h.pg.exec(`
    CREATE TABLE practice_sessions (user_id text, attempt_log jsonb, ended_at timestamptz,
      created_at timestamptz DEFAULT now());
    INSERT INTO practice_sessions (user_id, attempt_log) VALUES ('noa', '[
      {"question_id":"p1","concept_id":"functions_quadratic","stem_en":"Read the graph of f","correct":true,"hints_used":1}]');
    INSERT INTO test_attempts (learner_id, questions, item_scores, grading_status) VALUES ('noa',
      '[{"id":"t1","topic":"functions_quadratic","stem":"Read the graph of f"}]', '{"t1":0.5}', 'complete');
  `);
  const { latest } = await view();
  expect(latest.map((e) => [e.source.en, e.what.en]).sort()).toEqual([
    ['Practice', 'did not solve it alone'],
    ['Test', 'less than 60% of the points'],
  ]);
});

it('shows nothing before the migration has run, and the save fails', async () => {
  await h.pg.exec('ALTER TABLE learner_way_events RENAME TO not_there_yet');
  expect(await view()).toMatchObject({ total: 0, mine: null });
  await expect(suggest('teacher', { way: 'graph', reason })).rejects.toThrow();
});

it('takes a teacher’s suggestion with a reason, and says whether the answers agree', async () => {
  expect(await suggest('teacher', { way: 'drawing', reason })).toBe(200);
  expect((await view()).mine).toMatchObject({ id: 'drawing', reason, agrees: null });
  await recordWays('noa', [...answers('graph', 12, 0), ...answers('numbers', 2, 10)]);
  expect((await view()).mine).toMatchObject({ agrees: false });
  expect(await suggest('teacher', { way: 'graph', reason })).toBe(200);
  expect((await view()).mine).toMatchObject({ id: 'graph', agrees: true });
  // The student is not told.
  expect((await h.pg.query('SELECT 1 FROM notifications')).rows).toEqual([]);

  h.user = 'teacher';
  const req = new Request('http://test', { method: 'DELETE' });
  expect((await takeBack(req, at('noa'))).status).toBe(200);
  expect((await view()).mine).toBe(null);
});

it('refuses a missing reason, an unknown way and anyone who is not their teacher', async () => {
  expect(await suggest('teacher', { way: 'drawing', reason: '  ' })).toBe(400);
  expect(await suggest('teacher', { way: 'smell', reason })).toBe(400);
  for (const user of ['noa', 'other-teacher']) {
    expect(await suggest(user, { way: 'drawing', reason })).toBe(404);
  }
  expect((await view()).mine).toBe(null);
});
