/**
 * AS-141: the needs_human hand-off must notify the teacher once per attempt. gradeNextOpenItem is
 * called by the learner's poll (weekly-quiz) and by the grade-attempts cron drain at the same time;
 * both can read the attempt as pending and settle it to needs_human. Fake neon models test_attempts
 * and grading_slots at statement granularity (every statement yields, then applies atomically,
 * honouring the WHERE guards the code sends and RETURNING). The real attempt-release-notify runs;
 * social-db is mocked so the notices are counted. No DB, no network, no LLM.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const notices: Array<{ userId: string; kind: string; attemptId: unknown }> = [];
let graderCalls = 0;
vi.mock('@/lib/social-db', () => ({
  createNotification: async (n: {
    userId: string;
    kind: string;
    payload?: Record<string, unknown>;
  }) => {
    notices.push({ userId: n.userId, kind: n.kind, attemptId: n.payload?.attempt_id });
    return 'n';
  },
  getAcceptedTeacherForStudent: async () => ({ clerk_user_id: 'T1' }),
}));
vi.mock('@/lib/process-grader', async (orig) => {
  const actual = await orig<typeof import('@/lib/process-grader')>();
  return {
    ...actual,
    // the grader fails the item again: its last retry, so the attempt settles to needs_human
    gradeOpenItemProcess: async (args: {
      item_id: string;
      prior_retries: number;
      points_available: number;
    }) => {
      graderCalls += 1;
      await new Promise((r) => setTimeout(r, 5));
      return {
        item_id: args.item_id,
        status: 'failed',
        retries: args.prior_retries + 1,
        strengths: '',
        steps_present: '',
        steps_skipped: '',
        logic: '',
        material_anchoring: '',
        points_earned: 0,
        points_available: args.points_available,
        process_score: 0,
        next_fix: '',
      };
    },
  };
});
vi.mock('@/lib/neon-db', () => ({ getLearnerProfile: async () => null }));
vi.mock('./learner-xp', () => ({
  XP_REWARDS: { gate_pass: 0, quiz_pass: 0 },
  awardXp: async () => {},
  gateSourceId: (s: string) => s,
  quizPassSourceId: (s: string) => s,
  maybeAwardStreakXp: async () => {},
}));

type Row = Record<string, unknown> & {
  grading_status: string;
  grading_locked_until: number | null;
};
const db: {
  row: Row | null;
  slots: number;
  stale: Row | null;
  teacher: ((r: Row) => void) | null;
} = {
  row: null,
  slots: 0,
  stale: null,
  teacher: null,
};
const norm = (q: string) => q.replace(/\s+/g, ' ').trim();
const tick = () => new Promise((r) => setTimeout(r, 0));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

async function fakeSql(strings: TemplateStringsArray, ...v: unknown[]): Promise<unknown[]> {
  const q = norm(strings.join('$'));
  await tick();
  const r = db.row;
  if (/^(CREATE|ALTER|INSERT INTO grading_slots)/.test(q)) return [];
  if (q.startsWith('UPDATE grading_slots SET active = active + 1')) {
    if (db.slots < Number(v[0])) {
      db.slots += 1;
      return [{ active: db.slots }];
    }
    return [];
  }
  if (q.startsWith('UPDATE grading_slots')) {
    db.slots = Math.max(0, db.slots - 1);
    return [];
  }
  if (!r) return [];
  if (q.startsWith('SELECT') && q.includes('FROM test_attempts')) {
    if (v[0] !== r.id || v[1] !== r.learner_id) return [];
    return [clone(db.stale ?? r)]; // a stale read models a snapshot taken before another flip
  }
  if (!q.startsWith('UPDATE test_attempts')) {
    throw new Error(`fake db: unmodelled statement: ${q}`);
  }
  const returning = q.includes('RETURNING');
  if (q.startsWith("UPDATE test_attempts SET grading_status = 'grading'")) {
    if (v[0] !== r.id || v[1] !== r.learner_id) return [];
    // the AS-130 compare-and-set claim (separate branch) adds these guards and RETURNING
    const live = r.grading_locked_until !== null && r.grading_locked_until >= Date.now();
    if (q.includes("grading_status IN ('pending', 'grading')")) {
      if (!['pending', 'grading'].includes(r.grading_status) || live) return [];
    }
    Object.assign(r, { grading_status: 'grading', grading_locked_until: Date.now() + 45_000 });
    return returning
      ? [{ item_feedback: clone(r.item_feedback), item_scores: clone(r.item_scores) }]
      : [];
  }
  const release =
    "UPDATE test_attempts SET grading_status = 'pending', grading_locked_until = NULL";
  if (q.startsWith(release)) {
    if (r.grading_status === 'grading') {
      Object.assign(r, { grading_status: 'pending', grading_locked_until: null });
    }
    return [];
  }
  if (q.startsWith('UPDATE test_attempts SET item_feedback')) {
    if (v[2] !== r.id || v[3] !== r.learner_id) return [];
    // AS-143: the after-grade write is guarded to the in-progress states and RETURNs the row
    if (q.includes("grading_status IN ('pending', 'grading')")) {
      if (!['pending', 'grading'].includes(r.grading_status)) return [];
    }
    Object.assign(r, {
      item_feedback: JSON.parse(String(v[0])),
      item_scores: JSON.parse(String(v[1])),
      grading_status: 'pending',
      grading_locked_until: null,
    });
    return returning ? [{ id: r.id }] : [];
  }
  if (q.startsWith("UPDATE test_attempts SET grading_status = 'needs_human'")) {
    if (v[2] !== r.id || v[3] !== r.learner_id) return [];
    // AS-142: a teacher action that commits just before this (stale) statement arrives
    const teacher = db.teacher;
    db.teacher = null;
    teacher?.(r);
    const guarded = q.includes("grading_status IS DISTINCT FROM 'needs_human'");
    if (guarded && r.grading_status === 'needs_human') {
      return [];
    }
    // from-state allow-list: AND grading_status IN ('a', 'b', ...)
    const allow = /grading_status IN \(([^)]*)\)/.exec(q);
    if (allow && !allow[1]!.split(',').some((x) => x.trim() === `'${r.grading_status}'`)) {
      return [];
    }
    Object.assign(r, {
      item_feedback: JSON.parse(String(v[0])),
      item_scores: JSON.parse(String(v[1])),
      grading_status: 'needs_human',
      grading_locked_until: null,
    });
    return returning ? [{ id: r.id }] : [];
  }
  throw new Error(`fake db: unmodelled UPDATE: ${q}`);
}
vi.mock('@neondatabase/serverless', () => ({ neonConfig: {}, neon: () => fakeSql }));

const ID = '00000000-0000-4000-8000-000000000141';
const failed = (retries: number) => ({
  o1: { item_id: 'o1', status: 'failed', retries, process_score: 0, points_available: 20 },
});
function seed(over: Partial<Row> = {}): void {
  db.row = {
    id: ID,
    learner_id: 'L1',
    kind: 'quiz',
    plan_id: null,
    week_num: null,
    quiz_id: 'q1',
    locale: 'en',
    score: 0,
    passed: false,
    pass_threshold: 0.75,
    per_topic: {},
    weak_concepts: [],
    questions: [{ id: 'o1', stem: 'show work', topic: 't1', total_points: 20 }],
    answers: [{ item_id: 'o1', chosen: 'my steps' }],
    grading_status: 'pending',
    item_feedback: {},
    item_scores: {},
    open_item_ids: ['o1'],
    grading_locked_until: null,
    ...over,
  };
}

let mod: typeof import('./assessment-grading');
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://placeholder.invalid/db'; // placeholder; neon is mocked
  mod = await import('./assessment-grading');
});
beforeEach(() => {
  notices.length = 0;
  graderCalls = 0;
  db.slots = 0;
  db.stale = null;
  db.teacher = null;
});

/** n concurrent callers (learner poll + cron drain); then let the fire-and-forget notices land. */
async function fire(n: number) {
  const views = await Promise.all(Array.from({ length: n }, () => mod.gradeNextOpenItem('L1', ID)));
  for (let i = 0; i < 20; i += 1) await tick();
  return views;
}
const teacherNotices = () => notices.filter((n) => n.kind === 'test_needs_human_teacher');
const learnerNotices = () => notices.filter((n) => n.kind === 'test_needs_human');

describe('AS-141 needs_human teacher notice', () => {
  it('2 concurrent calls settling an exhausted attempt (nothing left to grade) send 1 teacher notice', async () => {
    seed({ item_feedback: failed(3) });
    const views = await fire(2);
    expect(views.map((x) => x?.grading_status)).toEqual(['needs_human', 'needs_human']);
    expect(db.row!.grading_status).toBe('needs_human');
    expect(teacherNotices()).toEqual([
      { userId: 'T1', kind: 'test_needs_human_teacher', attemptId: ID },
    ]);
    expect(learnerNotices()).toHaveLength(1);
  });

  it('2 concurrent calls whose last grader retry fails send 1 teacher notice', async () => {
    seed({ item_feedback: failed(2) });
    await fire(2);
    // both callers grade on this chain; with the AS-130 claim (separate branch) only one does
    expect(graderCalls).toBeGreaterThanOrEqual(1);
    expect(db.row!.grading_status).toBe('needs_human');
    expect(teacherNotices()).toHaveLength(1);
    expect(learnerNotices()).toHaveLength(1);
  });

  it('a single call still notifies the teacher and the learner (both paths)', async () => {
    seed({ item_feedback: failed(3) });
    await fire(1);
    expect(teacherNotices()).toHaveLength(1);
    expect(learnerNotices()).toHaveLength(1);
    notices.length = 0;
    seed({ item_feedback: failed(2) });
    await fire(1);
    expect(graderCalls).toBe(1);
    expect(teacherNotices()).toHaveLength(1);
    expect(learnerNotices()).toHaveLength(1);
  });

  it('an attempt already flagged needs_human sends no notice (fresh read or stale snapshot)', async () => {
    seed({ grading_status: 'needs_human', item_feedback: failed(3) });
    await fire(1);
    expect(notices).toHaveLength(0);
    // the caller read the row as pending just before another caller flagged it
    seed({ grading_status: 'needs_human', item_feedback: failed(3) });
    db.stale = { ...clone(db.row!), grading_status: 'pending' };
    const [v] = await fire(1);
    expect(v?.grading_status).toBe('needs_human');
    expect(db.row!.grading_status).toBe('needs_human');
    expect(notices).toHaveLength(0);
  });
});

/** What teacherUpdateTestAttempt (test-attempts.ts) writes: grade -> 'complete', reopen -> 'reopened'. */
const teacherComplete = (r: Row) => Object.assign(r, { grading_status: 'complete', score: 0.6 });
const teacherReopen = (r: Row) => Object.assign(r, { grading_status: 'reopened', passed: null });

describe('AS-142 a stale grader/cron caller does not overwrite a teacher action', () => {
  it('settle path: a teacher grade (complete) that lands first is not flipped to needs_human', async () => {
    seed({ item_feedback: failed(3) });
    db.teacher = teacherComplete;
    await fire(1);
    expect(db.row!.grading_status).toBe('complete');
    expect(notices).toHaveLength(0);
  });

  it('settle path: a teacher reopen that lands first stays reopened', async () => {
    seed({ item_feedback: failed(3) });
    db.teacher = teacherReopen;
    await fire(1);
    expect(db.row!.grading_status).toBe('reopened');
    expect(notices).toHaveLength(0);
  });

  it('after-last-grade path: a teacher grade or reopen after the grade write is kept', async () => {
    seed({ item_feedback: failed(2) });
    db.teacher = teacherComplete;
    await fire(1);
    expect(graderCalls).toBe(1);
    expect(db.row!.grading_status).toBe('complete');
    expect(notices).toHaveLength(0);
    seed({ item_feedback: failed(2) });
    db.teacher = teacherReopen;
    await fire(1);
    expect(db.row!.grading_status).toBe('reopened');
    expect(notices).toHaveLength(0);
  });

  it('an in-progress attempt (pending, or grading with an expired lock) still flips and notifies once', async () => {
    for (const grading_status of ['pending', 'grading']) {
      notices.length = 0;
      seed({ grading_status, grading_locked_until: null, item_feedback: failed(3) });
      const [v] = await fire(1);
      expect(v?.grading_status).toBe('needs_human');
      expect(db.row!.grading_status).toBe('needs_human');
      expect(teacherNotices()).toHaveLength(1);
      expect(learnerNotices()).toHaveLength(1);
    }
  });
});
