/** Readiness from stored answers, with the real queries on an in-memory Postgres. */
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return { pg: null as unknown as PGlite };
});
vi.mock('@neondatabase/serverless', () => {
  const neon = () => {
    const sql = (strings: TemplateStringsArray, ...values: unknown[]) =>
      db.pg
        .query(
          strings.reduce((q, s, i) => `${q}$${i}${s}`),
          values,
        )
        .then((r) => r.rows);
    sql.transaction = (queries: Promise<unknown>[]) => Promise.all(queries);
    return sql;
  };
  return { neonConfig: {}, neon };
});

import { getPlanPacing, repairPlanHorizon, type LearnerProfileRow } from './neon-db';
import { criticalConceptsForGoal, getFrontier } from './plan-pacing';

const GOAL = 'bagrut_math_5';
const core = getFrontier(GOAL)!.core.map((c) => c.id);
const critical = [...criticalConceptsForGoal(GOAL)];
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const right = { correct: true, gave_up: false, hints_used: 0, difficulty: 'medium', step: 'alone' };
/** One practice session with three questions on each topic. */
const practise = (topics: string[], extra: object = {}, days = 0) =>
  db.pg.query(
    `INSERT INTO practice_sessions (user_id, attempt_log, created_at) VALUES ('noa', $1, $2)`,
    [
      JSON.stringify(
        topics.flatMap((concept_id) =>
          Array.from({ length: 3 }, () => ({ concept_id, at: daysAgo(days), ...right, ...extra })),
        ),
      ),
      daysAgo(days),
    ],
  );
const test = (kind: string, quizId: string, scores: Record<string, number>, passed: boolean) =>
  db.pg.query(
    `INSERT INTO test_attempts (learner_id, kind, quiz_id, questions, item_scores, grading_status, passed)
     VALUES ('noa', $1, $2, $3, $4, 'complete', $5)`,
    [
      kind,
      quizId,
      JSON.stringify(Object.keys(scores).map((topic) => ({ id: topic, topic }))),
      JSON.stringify(scores),
      passed,
    ],
  );
const pacing = async (goal_key = GOAL, points_group = '5pt') =>
  (await getPlanPacing('noa', {
    points_group,
    subjects: ['math'],
    personality_profile: { goal_key },
  } as unknown as LearnerProfileRow))!;

beforeAll(async () => {
  db.pg = new PGlite();
  await db.pg.exec(`
    CREATE TABLE concept_mastery (learner_id text, concept_id text, score float, data_points int,
      last_activity timestamptz);
    CREATE TABLE skill_practice (learner_id text, skill_atom text, attempts int, successes int);
    CREATE TABLE practice_sessions (user_id text, attempt_log jsonb, created_at timestamptz,
      ended_at timestamptz);
    CREATE TABLE test_attempts (learner_id text, kind text, quiz_id text, questions jsonb,
      answers jsonb DEFAULT '[]', item_scores jsonb, grading_status text, passed boolean,
      created_at timestamptz DEFAULT now());
    CREATE TABLE learner_profiles (learner_id text, points_group text, subjects text[],
      next_test_date date, final_goal_date date, personality_profile jsonb);
    CREATE TABLE learning_plans (id uuid, learner_id text, start_date date, end_date date,
      status text, plan_adjustment_kind text, plan_last_adjusted_at timestamptz,
      updated_at timestamptz);
    CREATE TABLE plan_weeks (id uuid, plan_id uuid, week_number int, concepts text[], status text);
  `);
}, 30_000);
beforeEach(async () => {
  await db.pg.exec(`
    TRUNCATE concept_mastery, skill_practice, practice_sessions, test_attempts, learner_profiles,
      learning_plans, plan_weeks;
    INSERT INTO skill_practice SELECT 'noa', 'atom' || n, 1, 1 FROM generate_series(1, 5) n;
  `);
});
afterEach(() => vi.restoreAllMocks());

describe('getPlanPacing', () => {
  it('goes up with perfect practice', async () => {
    await practise(core);
    expect(await pacing()).toMatchObject({ remaining_scope: 0, readiness: 0.7, mock_passed: false });
  });

  it('does not go up with sign-up guesses', async () => {
    for (const id of core) {
      await db.pg.query(`INSERT INTO concept_mastery VALUES ('noa', $1, 0.9, 1, now())`, [id]);
    }
    expect((await pacing()).readiness).toBe(0);
  });

  it.each([
    ['a hint', { hints_used: 1 }],
    ['the solution', { correct: false, gave_up: true }],
    ['the worked example step', { step: 'example' }],
    ['an example that was on screen', { step: 'focus', example_shown: true }],
    ['no record of hints', { hints_used: undefined }],
    ['nobody checking it', { ungraded: true }],
  ])('does not count answers with %s', async (_, extra) => {
    await practise(core, extra);
    expect((await pacing()).readiness).toBe(0);
  });

  it('keeps every proven topic however much is practised after it', async () => {
    for (const id of critical) await practise([id]);
    const before = await pacing();
    for (let i = 0; i < 25; i++) await practise([critical[0]!]);
    expect(before.critical_coverage).toBeCloseTo(1, 2);
    expect((await pacing()).critical_coverage).toBeCloseTo(1, 2);
  });

  it('lets the latest answers decide, not the first ones', async () => {
    for (const days of [9, 8]) await practise(core, {}, days);
    for (const days of [2, 1]) await practise(core, { correct: false }, days);
    expect((await pacing()).readiness).toBe(0);
  });

  it('puts the answers of two ids for one topic together', async () => {
    await practise(['logarithms'], {}, 2);
    expect((await pacing()).remaining_scope).toBe(core.length - 1);
    await practise(['logarithmic_equations'], { correct: false }, 1);
    expect((await pacing()).remaining_scope).toBe(core.length);
  });

  it('fades with the time since the answers', async () => {
    await practise(core, {}, 45);
    expect((await pacing()).critical_coverage).toBeCloseTo(0.5, 2);
  });

  it('counts a weekly test, from the mastery line', async () => {
    await test('weekly_gate', 'w', { [critical[0]!]: 1, [critical[1]!]: 0.7 }, true);
    expect((await pacing()).critical_coverage).toBeCloseTo(1 / critical.length, 3);
  });

  it('does not let one answer in another kind of test prove a topic', async () => {
    await test('custom_quiz', 'q', { [critical[0]!]: 1 }, true);
    expect((await pacing()).critical_coverage).toBe(0);
  });

  it('says nothing about a test whose results are not released', async () => {
    await test('weekly_gate', 'w', { [critical[0]!]: 1 }, true);
    await db.pg.exec(`UPDATE test_attempts SET grading_status = 'needs_human'`);
    expect((await pacing()).critical_coverage).toBe(0);
  });

  it('works before the first practice or test ever made its table', async () => {
    await practise(core);
    await db.pg.exec(`ALTER TABLE test_attempts RENAME TO away`);
    const got = await pacing().finally(() => db.pg.exec(`ALTER TABLE away RENAME TO test_attempts`));
    expect(got.remaining_scope).toBe(0);
  });

  it('opens the exam gate only for an exam at the level of the goal', async () => {
    await test('mock_exam_seed', 'math_5pt_mock_1', {}, true);
    expect((await pacing()).mock_passed).toBe(true);
    expect((await pacing('bagrut_physics', '5pt')).mock_passed).toBe(false);
    await db.pg.exec(`UPDATE test_attempts SET quiz_id = 'math_3pt_mock_1'`);
    expect((await pacing()).mock_passed).toBe(false);
    expect((await pacing('university_prep', '')).mock_passed).toBe(false);
  });

  it('survives a broken log, and gives no number when the answers cannot be read', async () => {
    await practise(core);
    await db.pg.exec(`INSERT INTO practice_sessions VALUES
      ('noa', '[null, 3, {}]', now()), ('noa', '{}', now())`);
    expect((await pacing()).readiness).toBe(0.7);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(db.pg, 'query').mockRejectedValue(new Error('planted'));
    expect(await pacing()).toBeNull();
  });
});

describe('the study mode near the exam', () => {
  const modeAfterRepair = async () => {
    await db.pg.exec(`
      INSERT INTO learner_profiles VALUES ('noa', '5pt', '{math}', current_date + 10, NULL,
        '{"goal_key":"${GOAL}"}');
      INSERT INTO learning_plans VALUES ('00000000-0000-0000-0000-000000000001', 'noa',
        current_date - 10, current_date + 10, 'active', NULL, NULL, NULL);
      INSERT INTO plan_weeks VALUES ('00000000-0000-0000-0000-000000000002',
        '00000000-0000-0000-0000-000000000001', 1, '{derivatives_rules}', 'active');
    `);
    await repairPlanHorizon('noa');
    const { rows } = await db.pg.query<{ kind: string }>(
      `SELECT plan_adjustment_kind AS kind FROM learning_plans`,
    );
    return rows[0]!.kind;
  };

  it('turns to practice for a student who proved the topics', async () => {
    await practise(core);
    expect(await modeAfterRepair()).toBe('train_adapt');
  });

  it('stays with lessons for a student who only guessed high at sign-up', async () => {
    for (const id of core) {
      await db.pg.query(`INSERT INTO concept_mastery VALUES ('noa', $1, 0.9, 1, now())`, [id]);
    }
    expect(await modeAfterRepair()).toBe('horizon_repair');
  });
});
