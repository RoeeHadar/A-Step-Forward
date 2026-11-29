/**
 * AS-152: a weekly-gate pass completed the week (markWeekCompleted commits 'completed') and the
 * advance wrote the next week 'active' only after its reads, so every pass committed a state
 * with 0 active weeks that page loads and weeks[0]-fallback readers acted on. Now the advance
 * completes the still-active week in its own locked write. Real advanceRollingPlanWindow, the
 * real weekly-gate pass hook (weekly-quiz.ts) and the real teacher pass (teacher-gate-sync.ts)
 * against the in-memory plan_weeks fake of advance-gate-week.test.ts, extended with the week
 * completion statement and the active-week count after every committed write.
 * No DB, no network, no LLM.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://placeholder@localhost/none';
  type Week = { id: string; week_number: number; status: string; quiz_due_at: string | null };
  const state = {
    weeks: [] as Week[],
    beforeWrite: null as null | (() => void),
    texts: [] as string[],
    profilePatch: {} as Record<string, unknown>,
    planEndDate: null as string | null,
    /** AS-152: active-week count after every committed write (statement or transaction) */
    trace: [] as number[],
    marks: 0,
    /** AS-153: plan loads so far; a load whose 1-based index is in failPlanLoads throws */
    planLoads: 0,
    failPlanLoads: [] as number[],
    vals: [] as unknown[][],
  };
  const activeCount = () => state.weeks.filter((w) => w.status === 'active').length;
  const PLAN = '00000000-0000-0000-0000-0000000000aa';
  const profile = {
    learner_id: 'learner-1',
    goal: 'bagrut_math_5',
    grade_level: '12',
    points_group: '5pt',
    subjects: ['math'],
    hours_per_week: 6,
    preferred_style: null,
    attention_span: null,
    self_scores: null,
    background_notes: null,
    next_test_name: null,
    next_test_date: null,
    final_goal_date: null,
    mental_state: null,
    personality_profile: { goal_key: 'bagrut_math_5' },
    weak_concepts: null,
    strong_concepts: null,
    wellbeing_plan_bias: null,
    created_at: '2026-09-01T00:00:00.000Z',
    updated_at: '2026-09-01T00:00:00.000Z',
  };
  function run(text: string, vals: unknown[]): unknown[] {
    state.texts.push(text);
    state.vals.push(vals);
    if (/FROM learning_plans\s+WHERE learner_id/.test(text)) {
      state.planLoads += 1;
      if (state.failPlanLoads.includes(state.planLoads)) throw new Error('fake db: reload failed');
      return [
        {
          id: PLAN,
          learner_id: 'learner-1',
          goal: 'bagrut_math_5',
          start_date: '2026-09-01',
          end_date: state.planEndDate,
          status: 'active',
          plan_adjustment_kind: null,
          plan_last_adjusted_at: null,
          overflow_concepts: null,
        },
      ];
    }
    if (/SELECT id::text, week_number, concepts, quiz_due_at, status/.test(text)) {
      return [...state.weeks]
        .sort((a, b) => a.week_number - b.week_number)
        .map((w) => ({ ...w, concepts: [] as string[] }));
    }
    if (/SELECT id::text, week_number, concepts, status\s+FROM plan_weeks/.test(text)) {
      // repairPlanHorizon's week read
      return [...state.weeks]
        .sort((a, b) => a.week_number - b.week_number)
        .map((w) => ({ ...w, concepts: [] as string[] }));
    }
    if (/FROM learner_profiles/.test(text)) return [{ ...profile, ...state.profilePatch }];
    if (/UPDATE plan_weeks pw\s+SET status = 'completed'\s+FROM learning_plans lp/.test(text)) {
      // markWeekCompleted (weekly-quiz.ts) / the teacher pass (teacher-gate-sync.ts)
      state.marks += 1;
      const [planId, learnerId, weekNum] = vals as [string, string, number];
      const w = state.weeks.find((x) => x.week_number === weekNum && x.status === 'active');
      if (planId !== PLAN || learnerId !== 'learner-1' || !w) return [];
      w.status = 'completed';
      return [{ id: w.id }];
    }
    if (/FOR UPDATE/.test(text) && /FROM plan_weeks/.test(text)) {
      state.beforeWrite?.();
      return state.weeks.map((w) => ({ id: w.id }));
    }
    if (/WITH closed AS/.test(text)) {
      const [closeId, closeStatus, , , keepId] = vals as string[];
      // AS-138/139: the promote's due-date rule is read from the SQL text (params by position)
      const parts = text.split('?').map((p) => p.replace(/\s+/g, ' '));
      const i = parts.findIndex((p) =>
        /quiz_due_at = (COALESCE\(quiz_due_at, |CASE WHEN (quiz_due_at IS NULL )?(OR )?(quiz_due_at (<=|<) )?(THEN )?)$/.test(
          p,
        ),
      );
      const head = i >= 0 ? parts[i]! : '';
      const op = /quiz_due_at (<=|<) $/.exec(head)?.[1];
      const promoteNow = op ? (vals[i] as string) : undefined;
      const dueAt = op ? i + 1 : i;
      const promoteDue = i >= 0 ? (vals[dueAt] as string | null) : undefined;
      const promoteId = vals[i >= 0 ? dueAt + 1 : 5] as string;
      const refresh = (cur: string | null) => {
        if (/COALESCE\(quiz_due_at, $/.test(head)) return cur == null;
        if (cur == null) return /IS NULL/.test(head); // SQL: NULL <= now is NULL -> ELSE
        if (!op) return false;
        const d = Date.parse(cur);
        const n = Date.parse(String(promoteNow));
        return op === '<=' ? d <= n : d < n;
      };
      const target = state.weeks.find((w) => w.id === closeId);
      const otherActive = state.weeks.some(
        (o) => o.status === 'active' && o.id !== closeId && o.id !== keepId,
      );
      if (!target || target.status !== closeStatus || otherActive) return [];
      target.status = 'completed';
      const p = state.weeks.find((w) => w.id === promoteId);
      if (p && p.status === 'upcoming') {
        p.status = 'active';
        if (promoteDue !== undefined && refresh(p.quiz_due_at)) p.quiz_due_at = promoteDue;
      }
      // AS-149: the appended week, from the params actually sent (status rule read from the SQL)
      const at = (re: RegExp) => parts.findIndex((x, j) => j > 0 && re.test(x)) - 1;
      const has = at(/^::boolean AND EXISTS \(SELECT 1 FROM closed\)/);
      if (has >= 0 && vals[has] === true) {
        const n = at(/^::int, $/);
        const due = at(/^::timestamptz, /);
        const rule = /^::timestamptz, (?:'(\w+)'|CASE WHEN $)/.exec(parts[due + 1]!);
        const c = /^::uuid IS (NOT )?NULL THEN '(\w+)' ELSE '(\w+)' END/.exec(parts[due + 2] ?? '');
        if (!rule || (!rule[1] && !c)) throw new Error('unmodelled appended week status');
        const st = rule[1] ?? ((vals[due + 1] == null) !== Boolean(c![1]) ? c![2]! : c![3]!);
        state.weeks.push({
          id: String(vals[n - 2]),
          week_number: Number(vals[n]),
          status: st,
          quiz_due_at: (vals[due] as string | null) ?? null,
        });
      }
      return [{ id: closeId }];
    }
    return [];
  }
  function makeSql() {
    const q = (strings: TemplateStringsArray, ...vals: unknown[]) => {
      const text = strings.join('?');
      return {
        text,
        vals,
        then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
          return Promise.resolve()
            .then(() => {
              const out = run(text, vals);
              if (/^\s*(UPDATE|INSERT|DELETE|WITH)/.test(text)) state.trace.push(activeCount());
              return out;
            })
            .then(res, rej);
        },
      };
    };
    (q as unknown as { transaction: unknown }).transaction = async (
      qs: Array<{ text: string; vals: unknown[] }>,
    ) => {
      const out = qs.map((x) => run(x.text, x.vals));
      state.trace.push(activeCount());
      return out;
    };
    return q;
  }
  const countGateAttempts = vi.fn<(l: string, p: string, w: number) => Promise<number>>(
    async () => 0,
  );
  const getLatestGateWeakConcepts = vi.fn(async () => [] as string[]);
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { state, makeSql, countGateAttempts, getLatestGateWeakConcepts, PLAN, log };
});

vi.mock('server-only', () => ({}));
vi.mock('./logger', () => ({ logger: h.log }));
vi.mock('@neondatabase/serverless', () => ({ neon: () => h.makeSql(), neonConfig: {} }));
vi.mock('./test-attempts', () => ({
  countGateAttempts: h.countGateAttempts,
  getLatestGateWeakConcepts: h.getLatestGateWeakConcepts,
  ensureTestAttemptsTable: vi.fn(async () => undefined),
}));

vi.mock('server-only', () => ({}));
vi.mock('./logger', () => ({ logger: h.log }));
vi.mock('@neondatabase/serverless', () => ({ neon: () => h.makeSql(), neonConfig: {} }));
vi.mock('./test-attempts', () => ({
  countGateAttempts: h.countGateAttempts,
  getLatestGateWeakConcepts: h.getLatestGateWeakConcepts,
  ensureTestAttemptsTable: vi.fn(async () => undefined),
  GATE_PASS_THRESHOLD: 0.7,
}));

import { advanceRollingPlanWindow, repairPlanHorizon } from './neon-db';
import { syncGateAfterTeacherOverride } from './teacher-gate-sync';
import { weeklyGatePassHook } from './weekly-quiz';

const DAY = 24 * 60 * 60 * 1000;
const inDays = (d: number) => new Date(Date.now() + d * DAY).toISOString();
const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const week = (n: number, status: string) => ({
  id: id(n),
  week_number: n,
  status,
  quiz_due_at: inDays(n * 7 - 14),
});
const status = () => Object.fromEntries(h.state.weeks.map((w) => [w.week_number, w.status]));
const closeStatuses = () => h.state.texts.filter((t) => /WITH closed AS/.test(t)).length;

const SHAPES = {
  'with an upcoming week': ['completed', 'active', 'upcoming'],
  'no upcoming week': ['completed', 'active'],
} as const;
const AFTER = {
  'with an upcoming week': { 1: 'completed', 2: 'completed', 3: 'active', 4: 'upcoming' },
  'no upcoming week': { 1: 'completed', 2: 'completed', 3: 'active' },
};
type Shape = keyof typeof SHAPES;
const seed = (shape: Shape) => {
  h.state.weeks = SHAPES[shape].map((st, i) => week(i + 1, st));
};

const gatePass = (weekNum = 2, planId = h.PLAN) =>
  weeklyGatePassHook('learner-1')({ kind: 'weekly_gate', planId, weekNum, score: 0.9 });
const teacherPass = (weekNum = 2) =>
  syncGateAfterTeacherOverride({
    learnerId: 'learner-1',
    attemptId: 'a1',
    kind: 'weekly_gate',
    planId: h.PLAN,
    weekNum,
    passed: true,
    reopen: false,
  });

beforeEach(() => {
  h.log.warn.mockClear();
  h.state.beforeWrite = null;
  h.state.texts = [];
  h.state.profilePatch = {};
  h.state.planEndDate = null;
  h.state.trace = [];
  h.state.marks = 0;
  h.state.planLoads = 0;
  h.state.failPlanLoads = [];
  h.state.vals = [];
  h.countGateAttempts.mockReset().mockImplementation(async () => 0);
  h.getLatestGateWeakConcepts.mockReset().mockImplementation(async () => []);
});

describe('AS-152 a gate pass never commits a state with 0 active weeks', () => {
  for (const shape of Object.keys(SHAPES) as Shape[]) {
    it(`learner/cron pass hook (${shape}): one locked write, >= 1 active after every commit`, async () => {
      seed(shape);
      expect(await gatePass()).toBe(true);
      expect(status()).toEqual(AFTER[shape]);
      expect(h.state.trace.length).toBeGreaterThan(0);
      expect(h.state.trace).not.toContain(0);
      expect(h.state.marks).toBe(0); // completed inside the advance, not by markWeekCompleted
      expect(closeStatuses()).toBe(1);
    });

    it(`teacher pass (${shape}): one locked write, >= 1 active after every commit`, async () => {
      seed(shape);
      expect(await teacherPass()).toEqual({ advanced: true, revoked: false, queued: false });
      expect(status()).toEqual(AFTER[shape]);
      expect(h.state.trace).not.toContain(0);
      expect(h.state.marks).toBe(0);
    });
  }

  it('goal reached (next week past the goal date, no upcoming): the pass completes the last week', async () => {
    seed('no upcoming week');
    h.state.profilePatch = { final_goal_date: '2026-09-10' };
    expect(await gatePass()).toBe(true);
    expect(status()).toEqual({ 1: 'completed', 2: 'completed' });
    expect(h.state.marks).toBe(0);
    expect(closeStatuses()).toBe(1);
  });

  it("the close compare-and-sets the week from 'active' (a concurrent change makes it a no-op)", async () => {
    seed('with an upcoming week');
    h.state.beforeWrite = () => {
      // the week stopped being active after the snapshot (another pass completed it)
      h.state.weeks[1]!.status = 'completed';
    };
    const r = await advanceRollingPlanWindow('learner-1', {
      completeWeek: { planId: h.PLAN, weekNumber: 2 },
    });
    expect(r).toMatchObject({ advanced: false });
    expect(r.completedWeek).toBeUndefined();
    expect(status()).toEqual({ 1: 'completed', 2: 'completed', 3: 'upcoming' });
  });

  it('a page-load advance right after the pass finds the new active week and does nothing', async () => {
    seed('no upcoming week');
    await gatePass();
    h.state.texts = [];
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(false);
    expect(closeStatuses()).toBe(0); // no second advance write
    expect(status()).toEqual(AFTER['no upcoming week']);
  });
});

describe('AS-152 fallbacks keep the old behaviour', () => {
  it('week not active (already completed): no in-transaction completion, no write', async () => {
    h.state.weeks = [week(1, 'completed'), week(2, 'completed'), week(3, 'active')];
    const r = await advanceRollingPlanWindow('learner-1', {
      completeWeek: { planId: h.PLAN, weekNumber: 2 },
    });
    expect(r).toMatchObject({ advanced: false });
    expect(r.completedWeek).toBeUndefined();
    expect(h.state.trace).toEqual([]);
    expect(await gatePass()).toBe(false); // markWeekCompleted finds no active week 2 either
    expect(h.state.marks).toBe(1);
    expect(status()).toEqual({ 1: 'completed', 2: 'completed', 3: 'active' });
  });

  it('another plan id: no in-transaction completion; the mark (learner-scoped) is a no-op', async () => {
    seed('with an upcoming week');
    const other = '00000000-0000-0000-0000-0000000000bb';
    const r = await advanceRollingPlanWindow('learner-1', {
      completeWeek: { planId: other, weekNumber: 2 },
    });
    expect(r.completedWeek).toBeUndefined();
    expect(await gatePass(2, other)).toBe(false);
    expect(status()).toEqual({ 1: 'completed', 2: 'active', 3: 'upcoming' });
  });

  it('plan past its end date (needs_replan): the week is still completed, no advance', async () => {
    seed('with an upcoming week');
    h.state.planEndDate = '2026-01-01';
    expect(await gatePass()).toBe(false);
    expect(h.state.marks).toBe(1);
    expect(status()).toEqual({ 1: 'completed', 2: 'completed', 3: 'upcoming' });
  });

  it('the locked write fails (DB error): the week is completed the old way and advanced', async () => {
    seed('with an upcoming week');
    let failed = false;
    h.state.beforeWrite = () => {
      if (!failed) {
        failed = true;
        throw new Error('fake db: connection reset');
      }
    };
    expect(await gatePass()).toBe(true);
    expect(h.state.marks).toBe(1);
    expect(status()).toEqual(AFTER['with an upcoming week']);
  });
});

describe('AS-152 every gate pass goes through completeGateWeekAndAdvance', () => {
  // the learner submit (closed-only), the learner poll / cron hook and the teacher pass
  for (const [file, calls] of [
    ['weekly-quiz.ts', 2],
    ['teacher-gate-sync.ts', 1],
  ] as const) {
    it(`${file}: no direct advance after a week completion`, () => {
      const src = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
      expect(src).not.toMatch(/advanceRollingPlanWindow\(/);
      expect(src.match(/await completeGateWeekAndAdvance\(/g)?.length).toBe(calls);
    });
  }
});

describe('AS-153 a reload error after a committed advance is not a failure', () => {
  it('in-transaction pass: the reload after the commit throws -> still marked and advanced', async () => {
    seed('with an upcoming week');
    h.state.failPlanLoads = [2]; // 1 = the advance's snapshot, 2 = its reload after the commit
    expect(await gatePass()).toBe(true);
    expect(h.state.marks).toBe(0); // no fallback mark after a committed completion
    expect(status()).toEqual(AFTER['with an upcoming week']);
  });

  it('fallback path: the plain advance commits, then its reload throws -> advanced', async () => {
    seed('with an upcoming week');
    let failed = false;
    h.state.beforeWrite = () => {
      if (!failed) {
        failed = true;
        throw new Error('fake db: connection reset');
      }
    };
    h.state.failPlanLoads = [3]; // 1 = in-tx snapshot, 2 = fallback advance snapshot, 3 = its reload
    expect(await gatePass()).toBe(true);
    expect(h.state.marks).toBe(1);
    expect(status()).toEqual(AFTER['with an upcoming week']);
  });

  it('teacher pass: the reload after the commit throws -> advanced', async () => {
    seed('no upcoming week');
    h.state.failPlanLoads = [2];
    expect(await teacherPass()).toEqual({ advanced: true, revoked: false, queued: false });
  });
});

describe('AS-153 repairPlanHorizon re-tokens only the active week', () => {
  const writes = () =>
    h.state.texts.filter((t) => /UPDATE plan_weeks SET concepts|UPDATE learning_plans/.test(t));
  beforeEach(() => {
    h.state.profilePatch = { final_goal_date: '2027-06-01' }; // a goal deadline, nothing past it
  });

  for (const shape of ['completed, completed', 'completed, completed, upcoming']) {
    it(`no active week (${shape}): no token or plan_adjustment_kind write`, async () => {
      h.state.weeks = shape.split(', ').map((st, i) => week(i + 1, st));
      await repairPlanHorizon('learner-1');
      expect(writes()).toEqual([]);
    });
  }

  it('control: with an active week it still re-tokens that week (not week 1)', async () => {
    seed('with an upcoming week');
    await repairPlanHorizon('learner-1');
    const i = h.state.texts.findIndex((x) => /UPDATE plan_weeks SET concepts/.test(x));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(h.state.vals[i]).toContain(id(2)); // week 2 is the active week
    expect(writes().length).toBe(2); // the week tokens + learning_plans
  });
});
