/** Saves study plans with the real code and the real queries, on an in-memory Postgres. */
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return { pg: null as unknown as PGlite };
});
vi.mock('@neondatabase/serverless', () => {
  type Runner = Pick<PGlite, 'query'>;
  type Lazy = { run: (on: Runner) => Promise<unknown> };
  const neon = () => {
    // Like the real driver: a query runs when awaited, or inside transaction().
    const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.reduce((q, s, i) => `${q}$${i}${s}`);
      const run = async (on: Runner) => (await on.query(text, values)).rows;
      return {
        run,
        then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
          run(db.pg).then(ok, bad),
        catch: (bad: (e: unknown) => unknown) => run(db.pg).catch(bad),
      };
    };
    sql.transaction = (queries: Lazy[]) =>
      db.pg.transaction(async (tx) => {
        const out: unknown[] = [];
        for (const q of queries) out.push(await q.run(tx));
        return out;
      });
    return sql;
  };
  return { neonConfig: {}, neon };
});

import { maybeRefreshLearningPlanForSignals } from './adaptive-plan-refresh';
import { advanceRollingPlanWindow } from './neon-db';
import { executePlanUpdate } from './plan-apply';
import type { PlanUpdatePayload } from './plan-catalog';
import { applyPlanFromTeacher } from './teacher-plan';

const OLD_PLAN = '00000000-0000-0000-0000-000000000001';
const savedPlan = async () => {
  const { rows } = await db.pg.query<{ id: string; end: string; weeks: string[][] }>(
    `SELECT lp.id::text, lp.end_date::text AS end,
            (SELECT json_agg(w.concepts ORDER BY w.week_number) FROM plan_weeks w
             WHERE w.plan_id = lp.id) AS weeks
     FROM learning_plans lp WHERE lp.learner_id = 'noa'`,
  );
  expect(rows).toHaveLength(1);
  return rows[0]!;
};
const change = (extra: Partial<PlanUpdatePayload> = {}) =>
  executePlanUpdate(
    'noa',
    { confirmed: true, reason: 'made-up', priority_concepts: ['derivatives_rules'], ...extra },
    { agent: 'tutor', source: 'chat' },
  );

const teacherChange = () =>
  applyPlanFromTeacher({
    teacherId: 'teacher',
    studentId: 'noa',
    reason: 'made-up',
    plan: { priority_concepts: ['derivatives_rules'] },
  });

beforeAll(async () => {
  db.pg = new PGlite();
  await db.pg.exec(`
    CREATE TABLE learner_profiles (learner_id text PRIMARY KEY, goal text, grade_level text,
      points_group text, subjects text[], hours_per_week int, preferred_style text,
      attention_span int, self_scores jsonb, background_notes text, next_test_name text,
      next_test_date date, final_goal_date date, mental_state jsonb, personality_profile jsonb,
      wellbeing_plan_bias jsonb, weak_concepts text[], strong_concepts text[],
      learner_persona text, learner_persona_updated_at timestamptz,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE concept_mastery (learner_id text, concept_id text, score float, data_points int,
      last_activity timestamptz, created_at timestamptz, PRIMARY KEY (learner_id, concept_id));
    CREATE TABLE skill_practice (learner_id text, skill_atom text, attempts int, successes int,
      last_practiced timestamptz, PRIMARY KEY (learner_id, skill_atom));
    CREATE TABLE learning_plans (id uuid PRIMARY KEY, learner_id text NOT NULL UNIQUE,
      goal text NOT NULL, start_date date NOT NULL, end_date date,
      status text NOT NULL DEFAULT 'active', plan_schema_version int, plan_adjustment_kind text,
      plan_last_adjusted_at timestamptz, created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now());
    CREATE TABLE plan_weeks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      plan_id uuid NOT NULL REFERENCES learning_plans(id), week_number int NOT NULL,
      concepts text[] NOT NULL, content_ids uuid[], quiz_due_at timestamptz,
      status text NOT NULL DEFAULT 'upcoming', UNIQUE (plan_id, week_number));
  `);
}, 30_000);

/** A student in week 2 of a plan made 15 days ago. */
beforeEach(async () => {
  await db.pg.exec(`
    TRUNCATE learner_profiles, concept_mastery, skill_practice, learning_plans, plan_weeks;
    INSERT INTO learner_profiles (learner_id, goal, points_group, subjects, hours_per_week,
      personality_profile, mental_state)
    VALUES ('noa', 'Bagrut 5 units', '5pt', '{math}', 5, '{"goal_key":"bagrut_math_5"}', '{}');
    INSERT INTO concept_mastery VALUES ('noa', 'algebra_basics', 0.9, 1, now(), now());
    INSERT INTO learning_plans (id, learner_id, goal, start_date, end_date, created_at) VALUES
      ('${OLD_PLAN}', 'noa', 'old', current_date - 15, current_date + 60, now() - interval '15 days');
    INSERT INTO plan_weeks (plan_id, week_number, concepts, status) VALUES
      ('${OLD_PLAN}', 1, '{algebra_basics}', 'completed'),
      ('${OLD_PLAN}', 2, '{equations_quadratic}', 'active');
  `);
});
afterEach(() => vi.unstubAllEnvs());

describe('a plan change that someone asked for', () => {
  it('is saved when a student confirms it, with no empty week', async () => {
    const result = await change();
    expect(result).toMatchObject({ applied: true });
    expect(await savedPlan()).toMatchObject({
      id: result.planId,
      weeks: [['derivatives_rules']],
    });
  });

  it('is saved for a student with an exam date', async () => {
    const exam = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    const result = await change({ next_test_date: exam });
    expect(result).toMatchObject({ applied: true });
    expect(await savedPlan()).toMatchObject({ id: result.planId, end: exam });
  });

  it('keeps the exam and goal dates it does not mention, and plans up to them', async () => {
    await db.pg.exec(`UPDATE learner_profiles SET next_test_name = 'Bagrut',
      next_test_date = current_date + 40, final_goal_date = current_date + 60`);
    const dates = async () =>
      (
        await db.pg.query(
          `SELECT next_test_name, next_test_date::text, final_goal_date::text FROM learner_profiles`,
        )
      ).rows[0];
    const before = (await dates()) as { final_goal_date: string };
    expect(await change()).toMatchObject({ applied: true });
    expect(await teacherChange()).toEqual({ ok: true });
    expect(await dates()).toEqual(before);
    expect((await savedPlan()).end).toBe(before.final_goal_date);
  });

  it.each([
    ['and the goal date that came with it', 40, true],
    ['but not a goal date of its own', 60, false],
  ])('clears a cancelled exam, %s', async (_, goalInDays, goalCleared) => {
    await db.pg.exec(`UPDATE learner_profiles SET next_test_date = current_date + 40,
      final_goal_date = current_date + ${goalInDays}`);
    expect(await change({ clear_next_test: true })).toMatchObject({ applied: true });
    const { rows } = await db.pg.query(
      `SELECT next_test_date AS exam, final_goal_date IS NULL AS goal_cleared FROM learner_profiles`,
    );
    expect(rows).toEqual([{ exam: null, goal_cleared: goalCleared }]);
  });

  it('gives a plan with topics that goes on when the goal date has passed', async () => {
    await db.pg.exec(`UPDATE learner_profiles SET final_goal_date = current_date - 3`);
    expect(await teacherChange()).toEqual({ ok: true });
    const saved = await savedPlan();
    expect(saved.id).not.toBe(OLD_PLAN);
    expect(saved.weeks.flat()).toContain('derivatives_rules');
    expect(saved.end > new Date().toISOString().slice(0, 10)).toBe(true);

    await db.pg.exec(`UPDATE plan_weeks SET status = 'completed' WHERE week_number = 1`);
    expect(await advanceRollingPlanWindow('noa')).toMatchObject({ advanced: true });
    expect((await savedPlan()).weeks).toHaveLength(saved.weeks.length + 1);
  });

  it('is saved when a teacher makes it', async () => {
    expect(await teacherChange()).toEqual({ ok: true });
    const saved = await savedPlan();
    expect(saved.id).not.toBe(OLD_PLAN);
    expect(saved.weeks.flat()).toContain('derivatives_rules');
  });

  it('leaves the old plan whole while another change holds the lock', async () => {
    // PGlite has one connection, which can always take its own lock again. So a stand-in
    // function, found before the built-in one, answers "taken".
    await db.pg.exec(`
      CREATE FUNCTION public.pg_try_advisory_xact_lock(int) RETURNS boolean
        LANGUAGE sql VOLATILE AS 'SELECT false';
      SET search_path = public, pg_catalog;
    `);
    const result = await change();
    await db.pg.exec(`
      RESET search_path;
      DROP FUNCTION public.pg_try_advisory_xact_lock(int);
    `);
    expect(result).toMatchObject({
      applied: false,
      error: 'A plan update is already in progress for this learner',
    });
    expect(await savedPlan()).toMatchObject({
      id: OLD_PLAN,
      weeks: [['algebra_basics'], ['equations_quadratic']],
    });
  });
});

describe('one wrong answer on a topic the student rated 10 out of 10', () => {
  const answerWrong = async () => {
    await maybeRefreshLearningPlanForSignals('noa', 'mastery_update');
    // What applyPracticeMasteryUpdate stores: (0.9 * 1 + 0.35) / 2.
    await db.pg.exec(`UPDATE concept_mastery SET score = 0.625, data_points = 2`);
    return maybeRefreshLearningPlanForSignals('noa', 'mastery_update');
  };

  it('does not replace the plan', async () => {
    expect(await answerWrong()).toMatchObject({ refreshed: false, trigger: 'mastery_shock' });
    expect((await savedPlan()).id).toBe(OLD_PLAN);
  });

  it('would replace it with automatic rewrites on', async () => {
    vi.stubEnv('PLAN_AUTO_REWRITE', 'on');
    expect(await answerWrong()).toMatchObject({ refreshed: true, trigger: 'mastery_shock' });
    expect((await savedPlan()).id).not.toBe(OLD_PLAN);
  });
});
