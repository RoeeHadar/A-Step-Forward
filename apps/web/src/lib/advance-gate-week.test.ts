/**
 * AS-136: advanceRollingPlanWindow after a gate pass. No week is 'active' then, so
 * the "current week" used for the gate-attempt count, due-date (soft override) and
 * the AS-135 close guard must be the week the pass just closed, not weeks[0].
 * Drives the real function against an in-memory plan_weeks fake (no DB, no network).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://placeholder@localhost/none';
  type Week = { id: string; week_number: number; status: string; quiz_due_at: string | null };
  const state = {
    weeks: [] as Week[],
    beforeWrite: null as null | (() => void),
    texts: [] as string[],
    profilePatch: {} as Record<string, unknown>,
  };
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
    if (/FROM learning_plans\s+WHERE learner_id/.test(text)) {
      return [
        {
          id: PLAN,
          learner_id: 'learner-1',
          goal: 'bagrut_math_5',
          start_date: '2026-09-01',
          end_date: null,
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
    if (/FROM learner_profiles/.test(text)) return [{ ...profile, ...state.profilePatch }];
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
            .then(() => run(text, vals))
            .then(res, rej);
        },
      };
    };
    (q as unknown as { transaction: unknown }).transaction = async (
      qs: Array<{ text: string; vals: unknown[] }>,
    ) => qs.map((x) => run(x.text, x.vals));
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

import { advanceRollingPlanWindow } from './neon-db';

const DAY = 24 * 60 * 60 * 1000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();
const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const week = (n: number, status: string, dueDaysAgo: number) => ({
  id: id(n),
  week_number: n,
  status,
  quiz_due_at: ago(dueDaysAgo),
});
const status = () => Object.fromEntries(h.state.weeks.map((w) => [w.week_number, w.status]));

const warn = h.log.warn;
beforeEach(() => {
  warn.mockClear();
  h.state.beforeWrite = null;
  h.state.texts = [];
  h.state.profilePatch = {};
  h.countGateAttempts.mockReset().mockImplementation(async () => 0);
  h.getLatestGateWeakConcepts.mockReset().mockImplementation(async () => []);
});

describe('AS-136 advance after a gate pass uses the just-passed week', () => {
  it('linear history (control): weeks 1-3 completed -> advances, week 4 active', async () => {
    h.state.weeks = [
      week(1, 'completed', 15),
      week(2, 'completed', 8),
      week(3, 'completed', 1),
      week(4, 'upcoming', -6),
    ];
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(status()).toMatchObject({ 1: 'completed', 2: 'completed', 3: 'completed', 4: 'active' });
  });

  it('week 3 passed after reopen(1)+reopen(3) left week 1 upcoming -> must advance (not stuck)', async () => {
    // reopen(1) demoted week 4; reopen(3) demoted week 1 (AS-131 demotes any other active week).
    // The teacher then passed week 3. Week 1 is 6 days overdue, 0 week-1 attempts.
    h.state.weeks = [
      week(1, 'upcoming', 6),
      week(2, 'completed', 3),
      week(3, 'completed', 1),
      week(4, 'upcoming', -6),
    ];
    h.countGateAttempts.mockImplementation(async (_l, _p, w) => (w === 3 ? 2 : 0));
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(h.state.weeks.filter((w) => w.status === 'active')).toHaveLength(1);
    expect(h.countGateAttempts.mock.calls.map((c) => c[2])).toEqual([3]);
  });

  it('week 3 passed, week 1 long overdue: no soft-override carry-forward from week 1, its reopen is not silently completed', async () => {
    h.state.weeks = [
      week(1, 'upcoming', 20),
      week(2, 'completed', 3),
      week(3, 'completed', 1),
      week(4, 'upcoming', -6),
    ];
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(status()[1]).not.toBe('completed');
    expect(h.state.weeks.filter((w) => w.status === 'active')).toHaveLength(1);
    expect(h.getLatestGateWeakConcepts).not.toHaveBeenCalled();
  });
});

describe('AS-135 close guard: advanced:false + warn when the close row does not come back', () => {
  it('reopen of the passed week commits before the write -> advanced:false, revoke kept, logs', async () => {
    h.state.weeks = [week(1, 'completed', 8), week(2, 'completed', 1), week(3, 'upcoming', -6)];
    h.state.beforeWrite = () => {
      h.state.weeks[1]!.status = 'active'; // teacher reopen of week 2 wins the race
    };
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(false);
    expect(status()).toMatchObject({ 1: 'completed', 2: 'active', 3: 'upcoming' });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('[advanceRollingPlanWindow] close guard'),
      expect.objectContaining({ plan_id: h.PLAN }),
    );
  });

  it('active week overdue but a reopen of an older week commits first -> advanced:false, logs', async () => {
    h.state.weeks = [week(1, 'completed', 30), week(2, 'active', 20), week(3, 'upcoming', -6)];
    h.state.beforeWrite = () => {
      h.state.weeks[0]!.status = 'active';
      h.state.weeks[1]!.status = 'upcoming';
    };
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(false);
    expect(h.state.weeks.filter((w) => w.status === 'active')).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('[advanceRollingPlanWindow] close guard'),
      expect.objectContaining({ plan_id: h.PLAN }),
    );
  });
});

describe('AS-135 close guard (goal-reached branch)', () => {
  it('goal date passed, no upcoming week, reopen commits first -> advanced:false, logs', async () => {
    h.state.profilePatch = { final_goal_date: '2026-09-10' };
    h.state.weeks = [week(1, 'completed', 8), week(2, 'completed', 1)];
    h.state.beforeWrite = () => {
      h.state.weeks[1]!.status = 'active';
    };
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(false);
    expect(status()).toMatchObject({ 1: 'completed', 2: 'active' });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('close guard failed (goal-reached)'),
      expect.objectContaining({ plan_id: h.PLAN, week_id: id(2) }),
    );
  });

  it('goal date passed, no race -> closes and advances (goal reached)', async () => {
    h.state.profilePatch = { final_goal_date: '2026-09-10' };
    h.state.weeks = [week(1, 'completed', 8), week(2, 'completed', 1)];
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('AS-138 promotion (real advanceRollingPlanWindow)', () => {
  it('weeks [completed, completed, upcoming, upcoming] -> advance -> week 3 active, week 4 upcoming', async () => {
    h.state.weeks = [
      week(1, 'completed', 15),
      week(2, 'completed', 1),
      week(3, 'upcoming', -6),
      week(4, 'upcoming', -13),
    ];
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(status()).toMatchObject({ 1: 'completed', 2: 'completed', 3: 'active', 4: 'upcoming' });
  });

  it('promotes a queued week (NULL due date) with a fresh due date', async () => {
    h.state.weeks = [week(1, 'completed', 1), week(2, 'completed', 8), week(3, 'upcoming', -6)];
    h.state.weeks[2]!.quiz_due_at = null; // week 3 queued (AS-138 clears its due date)
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(status()[3]).toBe('active');
    const due = new Date(String(h.state.weeks[2]!.quiz_due_at)).getTime();
    expect(due).toBeGreaterThan(Date.now() + 7 * DAY - 60_000);
    expect(due).toBeLessThan(Date.now() + 7 * DAY + 60_000);
  });

  it('a promoted week that already has a due date keeps it', async () => {
    h.state.weeks = [week(1, 'completed', 1), week(2, 'upcoming', -6)];
    const before = h.state.weeks[1]!.quiz_due_at;
    await advanceRollingPlanWindow('learner-1');
    expect(status()[2]).toBe('active');
    expect(h.state.weeks[1]!.quiz_due_at).toBe(before);
  });
});

describe('AS-139 promotion refreshes a NULL or past due date (one clock, exactly 168h)', () => {
  const T = Date.parse('2026-11-11T00:00:00.000Z');
  const FRESH = new Date(T + 168 * 60 * 60 * 1000).toISOString();
  const iso = (ms: number) => new Date(ms).toISOString();
  const promote = async (due: string | null) => {
    h.state.weeks = [week(1, 'completed', 1), week(2, 'upcoming', 0)];
    h.state.weeks[1]!.quiz_due_at = due;
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(status()[2]).toBe('active');
    return h.state.weeks[1]!.quiz_due_at;
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: T });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('past due date (3 days ago) -> now + 168h', async () => {
    expect(await promote(iso(T - 3 * DAY))).toBe(FRESH);
  });
  it('NULL due date -> now + 168h', async () => {
    expect(await promote(null)).toBe(FRESH);
  });
  it('future due date (+2 days) -> kept', async () => {
    expect(await promote(iso(T + 2 * DAY))).toBe(iso(T + 2 * DAY));
  });
  it('boundary: due date == now counts as due (refreshed)', async () => {
    expect(await promote(iso(T))).toBe(FRESH);
  });
  it('1 ms in the future -> kept', async () => {
    expect(await promote(iso(T + 1))).toBe(iso(T + 1));
  });
});

describe('AS-149 no upcoming week (real advanceRollingPlanWindow, AS-148 append)', () => {
  it('gate pass on [completed, completed]: week 3 appended active, due now + 168h, one step', async () => {
    h.state.weeks = [week(1, 'completed', 8), week(2, 'completed', 1)];
    const t0 = Date.now();
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(status()).toEqual({ 1: 'completed', 2: 'completed', 3: 'active' });
    const due = Date.parse(String(h.state.weeks.find((w) => w.week_number === 3)!.quiz_due_at));
    expect(due - t0).toBeGreaterThanOrEqual(168 * 60 * 60 * 1000);
    expect(due - Date.now()).toBeLessThanOrEqual(168 * 60 * 60 * 1000);
    // the next page load finds the active week and does not advance again
    const r2 = await advanceRollingPlanWindow('learner-1');
    expect(r2.advanced).toBe(false);
    expect(status()).toEqual({ 1: 'completed', 2: 'completed', 3: 'active' });
  });

  it('with an upcoming week the appended week stays upcoming behind the promoted one', async () => {
    h.state.weeks = [week(1, 'completed', 8), week(2, 'completed', 1), week(3, 'upcoming', -6)];
    const r = await advanceRollingPlanWindow('learner-1');
    expect(r.advanced).toBe(true);
    expect(status()).toEqual({ 1: 'completed', 2: 'completed', 3: 'active', 4: 'upcoming' });
  });
});
