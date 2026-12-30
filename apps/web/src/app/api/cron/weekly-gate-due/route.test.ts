/**
 * Weekly test reminders, driven through the real job endpoint and the real
 * queries against an in-process Postgres. Only the database connection and the
 * loading of a full plan (used for learners with a teacher) are replaced.
 */
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const pg = vi.hoisted(() => ({ db: null as unknown }));
const db = new PGlite();
pg.db = db;

vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.reduce((q, part, i) => `${q}$${i}${part}`);
    return (await (pg.db as PGlite).query(text, values)).rows;
  },
}));
vi.mock('@/lib/neon-db', () => ({
  dbConfigured: true,
  getCurrentPlan: async (learnerId: string) => ({
    weeks: (
      await (pg.db as PGlite).query(
        `SELECT w.id::text, w.week_number, w.quiz_due_at, w.status FROM plan_weeks w
         JOIN learning_plans p ON p.id = w.plan_id WHERE p.learner_id = $1 ORDER BY 2`,
        [learnerId],
      )
    ).rows,
  }),
}));

/** As created by migration 0010. The other tables are created by the app's own code. */
const PLAN_TABLES = `
  CREATE TABLE learning_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), learner_id TEXT NOT NULL UNIQUE,
    goal TEXT NOT NULL, start_date DATE NOT NULL, end_date DATE,
    status TEXT NOT NULL DEFAULT 'active');
  CREATE TABLE plan_weeks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plan_id UUID NOT NULL REFERENCES learning_plans(id) ON DELETE CASCADE,
    week_number INT NOT NULL, concepts TEXT[] NOT NULL, quiz_due_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'upcoming', UNIQUE (plan_id, week_number));`;

let POST: (req: Request) => Promise<Response>;
let visitDashboard: (typeof import('@/lib/social-db'))['maybeNotifyWeeklyGateDue'];

async function run(key = 'right-key', limit = 150) {
  const res = await POST(
    new Request(`http://test/api/cron/weekly-gate-due?limit=${limit}`, {
      method: 'POST',
      headers: { 'x-cron-secret': key },
    }),
  );
  return { status: res.status, body: res.ok ? await res.json() : null };
}

/** A learner in week 2, whose test was due `dueDaysAgo` days ago. */
async function learner(id: string, dueDaysAgo: number, endsInDays = 60) {
  const plan = await db.query<{ id: string }>(
    `INSERT INTO learning_plans (learner_id, goal, start_date, end_date)
     VALUES ($1, 'g', CURRENT_DATE - 30, CURRENT_DATE + $2::int) RETURNING id::text`,
    [id, endsInDays],
  );
  const planId = plan.rows[0]!.id;
  const week = async (n: number, daysAgo: number, status: string) =>
    (
      await db.query<{ id: string }>(
        `INSERT INTO plan_weeks (plan_id, week_number, concepts, quiz_due_at, status)
         VALUES ($1, $2, '{}', NOW() - $3::int * INTERVAL '1 day', $4) RETURNING id::text`,
        [planId, n, daysAgo, status],
      )
    ).rows[0]!.id;
  await week(1, dueDaysAgo + 7, 'completed');
  const weekId = await week(2, dueDaysAgo, 'active');
  await week(3, dueDaysAgo - 7, 'upcoming');
  return { planId, weekId };
}
async function user(id: string, role = 'learner') {
  await db.query(
    `INSERT INTO app_users (clerk_user_id, role, username, real_name) VALUES ($1, $2, $1, $1)`,
    [id, role],
  );
}
const link = (student: string, status: string) =>
  db.query(
    `INSERT INTO teacher_student_links (teacher_id, student_id, status, initiated_by)
     VALUES ('teacher', $1, $2, 'teacher')`,
    [student, status],
  );
const attempt = (id: string, planId: string, passed: boolean, grading: string) =>
  db.query(
    `INSERT INTO test_attempts (learner_id, kind, plan_id, week_num, passed, grading_status)
     VALUES ($1, 'weekly_gate', $2, 2, $3, $4)`,
    [id, planId, passed, grading],
  );
const inbox = async (id: string) =>
  (
    await db.query<{ kind: string; title: string; body: string; href: string }>(
      `SELECT kind, title, body, href FROM notifications WHERE user_id = $1`,
      [id],
    )
  ).rows;
/** Moves every sent reminder into the past, which is how the tests let time go by. */
const daysPass = (n: number) =>
  db.query(`UPDATE notifications SET created_at = created_at - $1::int * INTERVAL '1 day'`, [n]);

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://u:p@example.test/db');
  vi.stubEnv('CRON_SECRET', 'right-key');
  await db.exec(PLAN_TABLES);
  const social = await import('@/lib/social-db');
  visitDashboard = social.maybeNotifyWeeklyGateDue;
  await social.ensureSocialTables();
  await (await import('@/lib/test-attempts')).ensureTestAttemptsTable();
  ({ POST } = await import('./route'));
}, 60_000);
beforeEach(async () => {
  await db.exec(`TRUNCATE learning_plans, plan_weeks, notifications, test_attempts,
                 teacher_student_links, app_users CASCADE`);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.close();
});

describe('weekly test reminders for learners without a teacher', () => {
  it('reminds once the test is due, with a link that opens that test', async () => {
    const { planId, weekId } = await learner('solo', 1);
    expect((await run()).body).toMatchObject({ reminded: 1, errors: [] });
    expect(await inbox('solo')).toEqual([
      {
        kind: 'weekly_gate_due',
        title: 'הגיע הזמן למבחן השבועי / Time for your weekly test',
        body: 'המבחן של שבוע 2 מחכה לך. / Your week 2 test is waiting.',
        href: `/quiz/${weekId}?plan_id=${planId}&week_num=2`,
      },
    ]);
  });

  it('stays quiet before the test is due', async () => {
    await learner('early', -1);
    expect((await run()).body.reminded).toBe(0);
    expect(await inbox('early')).toEqual([]);
  });

  it('repeats weekly after the last reminder was read, never sooner', async () => {
    await learner('solo', 1);
    await run();
    await db.query('UPDATE notifications SET read_at = NOW()');
    await daysPass(6);
    expect((await run()).body.reminded).toBe(0);
    await daysPass(1);
    expect((await run()).body.reminded).toBe(1);
    expect(await inbox('solo')).toHaveLength(2);
  });

  it('does not pile up while a learner is away', async () => {
    const { planId } = await learner('away', 1);
    await run();
    await daysPass(30);
    expect((await run()).body.reminded).toBe(0);
    // A new week is a new test, so the old unread reminder does not hide it.
    await db.query(
      `UPDATE plan_weeks SET status = CASE week_number WHEN 3 THEN 'active' ELSE 'completed' END,
         quiz_due_at = NOW() - INTERVAL '1 hour' WHERE plan_id = $1`,
      [planId],
    );
    expect((await run()).body.reminded).toBe(1);
  });

  it('an earlier passed test does not silence this week', async () => {
    const { planId } = await learner('solo', 1);
    await attempt('solo', planId, true, 'complete');
    await db.query('UPDATE test_attempts SET week_num = 1');
    expect((await run()).body.reminded).toBe(1);
  });

  it('skips a test that was passed or waits for a grade, not one that was failed', async () => {
    const cases: Array<[string, boolean, string]> = [
      ['passed', true, 'complete'],
      ['pending', false, 'pending'],
      ['needs-human', false, 'needs_human'],
      ['failed', false, 'complete'],
    ];
    for (const [id, passed, grading] of cases) {
      const { planId } = await learner(id, 1);
      await attempt(id, planId, passed, grading);
    }
    expect((await run()).body.reminded).toBe(1);
    expect(await inbox('failed')).toHaveLength(1);
  });

  it('skips plans that ended or are not active, and teachers', async () => {
    await learner('ended', 1, -1);
    await learner('paused', 1);
    await db.query(`UPDATE learning_plans SET status = 'paused' WHERE learner_id = 'paused'`);
    await user('teacher', 'educator');
    await learner('teacher', 1);
    expect((await run()).body.reminded).toBe(0);
  });

  it('keeps the existing notice for learners with a teacher; a pending invite is no teacher', async () => {
    await user('teacher', 'educator');
    for (const [id, status] of [
      ['linked', 'accepted'],
      ['invited', 'pending'],
    ] as const) {
      await user(id);
      await learner(id, 1);
      await link(id, status);
    }
    expect((await run()).body).toMatchObject({ notified: 1, reminded: 1, errors: [] });
    expect((await inbox('linked')).map((n) => n.title)).toEqual([
      'השער השבועי באיחור / Weekly gate overdue',
    ]);
    expect(await inbox('teacher')).toHaveLength(1);
    expect((await inbox('invited')).map((n) => n.title)).toEqual([
      'הגיע הזמן למבחן השבועי / Time for your weekly test',
    ]);
  });

  it('opening the dashboard reminds only that learner, and the job does not repeat it', async () => {
    const { weekId } = await learner('solo', 1);
    await learner('other', 5);
    const due = new Date(Date.now() - 86_400_000).toISOString();
    await visitDashboard({ learnerId: 'solo', weekId, weekNumber: 2, quizDueAt: due });
    expect(await inbox('solo')).toHaveLength(1);
    expect(await inbox('other')).toEqual([]);
    expect((await run()).body.reminded).toBe(1);
    expect(await inbox('solo')).toHaveLength(1);
  });

  it('keeps to the limit, longest overdue first, and refuses a wrong key', async () => {
    await learner('one-day', 1);
    await learner('five-days', 5);
    expect((await run('wrong-key')).status).toBe(401);
    expect(await inbox('five-days')).toEqual([]);
    expect((await run('right-key', 1)).body.reminded).toBe(1);
    expect(await inbox('five-days')).toHaveLength(1);
    expect(await inbox('one-day')).toEqual([]);
  });
});
