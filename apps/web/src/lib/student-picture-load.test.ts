/** Runs the real queries on an in-memory Postgres with made-up students. */
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return { pg: null as unknown as PGlite };
});
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon:
    () =>
    async (strings: TemplateStringsArray, ...values: unknown[]) =>
      (await db.pg.query(strings.reduce((q, s, i) => `${q}$${i}${s}`), values)).rows,
}));

import { logger } from './logger';
import { getMockExamById } from './mock-exam-catalog';
import { getPlanPacing, type LearnerProfileRow } from './neon-db';
import { getFrontier } from './plan-pacing';
import type { StudentPicture } from './student-picture';
import { loadStudentPicture } from './student-picture-load';

const loaded = {
  plan: null,
  profile: {
    points_group: '5pt',
    subjects: ['math'],
    personality_profile: { goal_key: 'bagrut_math_5' },
  } as unknown as LearnerProfileRow,
};
const answered = (p: StudentPicture) =>
  p.concepts.filter((c) => c.answers > 0).map((c) => [c.conceptId, c.answers]);

beforeAll(async () => {
  db.pg = new PGlite();
  await db.pg.exec(`
    CREATE TABLE concept_mastery (learner_id text, concept_id text, score float, data_points int,
      last_activity timestamptz);
    CREATE TABLE practice_sessions (user_id text, attempted int, attempt_log jsonb,
      created_at timestamptz DEFAULT now(), ended_at timestamptz);
    CREATE TABLE test_attempts (learner_id text, kind text DEFAULT 'custom_quiz', quiz_id text,
      questions jsonb, answers jsonb DEFAULT '[]', item_scores jsonb, grading_status text, created_at timestamptz DEFAULT now());
    INSERT INTO concept_mastery VALUES
      ('noa', 'logarithms', 0.5, 1, now()), ('dan', 'derivatives_rules', 0.35, 9, now());
    INSERT INTO practice_sessions (user_id, attempted, attempt_log) VALUES
      ('noa', 2, '[{"concept_id":"logarithms","correct":false,"gave_up":true,"hints_used":2},
        {"concept_id":"logarithms","correct":true,"gave_up":false,"hints_used":1}]'),
      ('dan', 1, '[{"concept_id":"logarithms","correct":false,"gave_up":true,"hints_used":2}]');
    INSERT INTO test_attempts (learner_id, questions, item_scores, grading_status) VALUES
      ('dan', '[{"id":"a","topic":"logarithms"}]', '{"a":1}', 'complete'),
      ('noa', '[{"id":"a","topic":"logarithms"}]', '{"a":1}', 'complete'),
      ('noa', '[{"id":"b","topic":"sequences_geometric"}]', '{"b":0}', 'needs_human');
  `);
  const exam = getMockExamById('math_5pt_paper2_mock_1')!.sections.flatMap((x) => x.questions);
  const sat = (stemOf: (q: (typeof exam)[number]) => string) => [
    JSON.stringify(
      exam
        .filter((q) => ['chAq1', 'chAq2', 'chBq1'].includes(q.id))
        .map((q) => ({ id: q.id, topic: 'chapter', stem: stemOf(q) })),
    ),
    JSON.stringify([
      { item_id: 'chAq1', chosen: ' ' },
      { item_id: 'chAq2', chosen: 'r=4' },
      { item_id: 'chBq1', chosen: 'x' },
    ]),
    JSON.stringify({ chAq1: 0, chAq2: 0.9, chBq1: 0.2 }),
  ];
  for (const [learner, stemOf] of [
    ['gil', (q) => q.body_he],
    ['old-exam', (q) => `an earlier question ${q.id}`],
  ] as Array<[string, (q: (typeof exam)[number]) => string]>) {
    await db.pg.query(
      `INSERT INTO test_attempts (learner_id, kind, quiz_id, questions, answers, item_scores, grading_status)
       VALUES ($1, 'mock_exam_seed', 'math_5pt_paper2_mock_1', $2, $3, $4, 'complete')`,
      [learner, ...sat(stemOf)],
    );
  }
}, 30_000);

describe('loadStudentPicture', () => {
  it("joins one student's practice and released tests, and nobody else's", async () => {
    const p = await loadStudentPicture('noa', loaded);
    expect(answered(p)).toEqual([['logarithms', 3]]);
    expect(p.howTheyLearn).toMatchObject({ gaveUp: 1, afterHint: { answers: 1, correct: 1 } });
    const at = p.concepts.find((c) => c.conceptId === 'logarithms')!.lastAnswerAt!;
    expect(at).toBe(new Date(at).toISOString());
  });

  it('ignores full-exam answers to a question that has since been replaced', async () => {
    expect(answered(await loadStudentPicture('old-exam', loaded))).toEqual([]);
  });

  it('learns from a full exam by topic, and not from a question they chose to skip', async () => {
    const p = await loadStudentPicture('gil', loaded);
    expect(answered(p)).toEqual([
      ['analytic_geometry', 1],
      ['derivatives_exponential_logarithm', 1],
    ]);
    expect(p.recentMistakes.map((m) => m.conceptId)).toEqual(['derivatives_exponential_logarithm']);
  });

  it('keeps a result hidden until it is released', async () => {
    const p = await loadStudentPicture('noa', loaded);
    expect(p.concepts.find((c) => c.conceptId === 'sequences_geometric')).toMatchObject({
      answers: 0,
      standing: 'unknown',
    });
    expect(p.recentMistakes.map((m) => m.conceptId)).toEqual(['logarithms']);
  });

  it('still answers when a table is missing', async () => {
    await db.pg.exec('ALTER TABLE test_attempts RENAME TO gone');
    const p = await loadStudentPicture('noa', loaded);
    await db.pg.exec('ALTER TABLE gone RENAME TO test_attempts');
    expect(answered(p)).toEqual([['logarithms', 2]]);
  });

  it('reports a profile it could not read, and claims no topic', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined as never);
    // The made-up database has no learner_profiles table.
    const p = await loadStudentPicture('noa', { plan: null });
    expect(warn.mock.calls.map((c) => c[0])).toEqual(['[student-picture] profile not read']);
    expect(p).toMatchObject({ concepts: [], isNew: false });
    warn.mockRestore();
  });
});

describe('getPlanPacing', () => {
  const at5 = {
    points_group: '5pt',
    subjects: ['math'],
    personality_profile: { goal_key: 'bagrut_math_5' },
  } as unknown as LearnerProfileRow;
  const core = getFrontier('bagrut_math_5')!.core.map((c) => c.id);
  const practise = (who: string, extra: object) =>
    db.pg.query(
      `INSERT INTO practice_sessions (user_id, attempted, attempt_log) VALUES ($1, 3, $2)`,
      [
        who,
        JSON.stringify(
          core.flatMap((concept_id) =>
            Array.from({ length: 3 }, () => ({
              concept_id,
              correct: true,
              gave_up: false,
              hints_used: 0,
              difficulty: 'medium',
              at: new Date().toISOString(),
              ...extra,
            })),
          ),
        ),
      ],
    );
  const average = (score: number) => Object.fromEntries(core.map((id) => [id, score]));
  const passExam = (who: string, exam: string) =>
    db.pg.query(
      `INSERT INTO test_attempts (learner_id, kind, quiz_id, questions, grading_status, passed)
       VALUES ($1, 'mock_exam_seed', $2, '[]', 'complete', true)`,
      [who, exam],
    );
  beforeAll(async () => {
    await db.pg.exec(`
      ALTER TABLE test_attempts ADD COLUMN passed boolean;
      CREATE TABLE skill_practice (learner_id text, skill_atom text, attempts int, successes int);
      INSERT INTO skill_practice SELECT who, 'atom' || n, 1, 1
        FROM unnest(ARRAY['perfect', 'hinted', 'guess']) who, generate_series(1, 5) n;
    `);
    await practise('perfect', {});
    await practise('hinted', { hints_used: 1 });
  });
  const readiness = async (who: string, score: number) =>
    (await getPlanPacing(who, at5, average(score)))!;

  it('goes up with practice done alone, not with hints or sign-up guesses', async () => {
    const perfect = await readiness('perfect', 0.75);
    expect(perfect.remaining_scope).toBe(0);
    expect(perfect.readiness).toBeCloseTo(0.7, 5);
    expect((await readiness('hinted', 0.75)).readiness).toBe(0);
    expect((await readiness('guess', 0.9)).readiness).toBe(0);
  });

  it('opens the rest after a full exam at their level, not another one', async () => {
    await passExam('perfect', 'math_3pt_mock_1');
    expect((await readiness('perfect', 0.75)).mock_passed).toBe(false);
    await passExam('perfect', 'math_5pt_mock_1');
    const after = await readiness('perfect', 0.75);
    expect(after.mock_passed).toBe(true);
    expect(after.readiness).toBeCloseTo(0.95, 5);
  });
});
