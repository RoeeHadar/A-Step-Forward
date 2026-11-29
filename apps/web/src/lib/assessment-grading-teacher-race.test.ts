/**
 * AS-143: a grader or cron caller must not undo a teacher action. While the grader's LLM call runs,
 * the teacher may grade the attempt ('complete') or reopen it ('reopened', teacherUpdateTestAttempt).
 * The after-grade write and finalizeAttempt must not put it back to pending / complete, and no flip,
 * release, onPassed or notice may follow. Fake neon models test_attempts at statement granularity
 * (each statement yields, then applies atomically) and honours the WHERE guards the code sends:
 * IN (...) allow-lists, <> 'complete', = 'grading', the lock-expiry check, and RETURNING.
 * No DB, no network, no LLM.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type Row = Record<string, unknown> & {
  grading_status: string;
  grading_locked_until: number | null;
};
const h = vi.hoisted(() => ({
  counts: { grader: 0, onPassed: 0, released: 0, needsHuman: 0 },
  graderStatus: 'graded' as 'graded' | 'failed',
  /** teacher action that commits while the grader's LLM call is in flight */
  duringGrade: null as ((r: Record<string, unknown>) => void) | null,
  /** teacher action that commits just before the next statement matching `prefix` */
  before: null as { prefix: string; act: (r: Record<string, unknown>) => void } | null,
  row: null as Record<string, unknown> | null,
}));

vi.mock('@/lib/process-grader', async (orig) => {
  const actual = await orig<typeof import('@/lib/process-grader')>();
  return {
    ...actual,
    gradeOpenItemProcess: async (args: {
      item_id: string;
      prior_retries: number;
      points_available: number;
    }) => {
      h.counts.grader += 1;
      await new Promise((r) => setTimeout(r, 5)); // slow LLM call
      const act = h.duringGrade;
      h.duringGrade = null;
      if (act && h.row) act(h.row);
      const ok = h.graderStatus === 'graded';
      return {
        item_id: args.item_id,
        status: h.graderStatus,
        retries: ok ? args.prior_retries : args.prior_retries + 1,
        strengths: '',
        steps_present: '',
        steps_skipped: '',
        logic: '',
        material_anchoring: '',
        points_earned: ok ? 18 : 0,
        points_available: args.points_available,
        process_score: ok ? 0.9 : 0,
        next_fix: '',
      };
    },
  };
});
vi.mock('@/lib/neon-db', () => ({ getLearnerProfile: async () => null }));
vi.mock('@/lib/attempt-release-notify', () => ({
  notifyAttemptReleased: async () => {
    h.counts.released += 1;
  },
  notifyAttemptNeedsHuman: async () => {
    h.counts.needsHuman += 1;
  },
}));
vi.mock('./learner-xp', () => ({
  XP_REWARDS: { gate_pass: 0, quiz_pass: 0 },
  awardXp: async () => {},
  gateSourceId: (s: string) => s,
  quizPassSourceId: (s: string) => s,
  maybeAwardStreakXp: async () => {},
}));

const norm = (q: string) => q.replace(/\s+/g, ' ').trim();
const tick = () => new Promise((r) => setTimeout(r, 0));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
let stale: Row | null = null;
const statements: string[] = [];
let slots = 0;

/** WHERE guards on test_attempts beyond id/learner: only the ones present in the SQL apply. */
function guardsHold(q: string, r: Row): boolean {
  const where = q.slice(q.lastIndexOf(' WHERE '));
  const allow = /grading_status IN \(([^)]*)\)/.exec(where);
  const listed = allow?.[1]!.split(',').map((x) => x.trim());
  if (listed && !listed.includes(`'${r.grading_status}'`)) return false;
  if (where.includes("grading_status <> 'complete'") && r.grading_status === 'complete') {
    return false;
  }
  if (where.includes("AND grading_status = 'grading'") && r.grading_status !== 'grading') {
    return false;
  }
  const live = r.grading_locked_until !== null && r.grading_locked_until >= Date.now();
  if (where.includes('grading_locked_until IS NULL OR grading_locked_until < NOW()') && live) {
    return false;
  }
  return true;
}

async function fakeSql(strings: TemplateStringsArray, ...v: unknown[]): Promise<unknown[]> {
  const q = norm(strings.join('$'));
  await tick();
  statements.push(q);
  if (h.before && q.startsWith(h.before.prefix) && h.row) {
    const { act } = h.before;
    h.before = null;
    act(h.row);
  }
  const r = h.row as Row | null;
  if (/^(CREATE|ALTER|INSERT INTO grading_slots)/.test(q)) return [];
  if (q.startsWith('UPDATE grading_slots SET active = active + 1')) {
    if (slots < Number(v[0])) {
      slots += 1;
      return [{ active: slots }];
    }
    return [];
  }
  if (q.startsWith('UPDATE grading_slots')) {
    slots = Math.max(0, slots - 1);
    return [];
  }
  if (!r) return [];
  if (q.startsWith('SELECT') && q.includes('FROM test_attempts')) {
    const snap = stale ?? r;
    stale = null;
    return [clone(snap)];
  }
  if (!q.startsWith('UPDATE test_attempts')) throw new Error(`fake db: unmodelled statement: ${q}`);
  const returning = q.includes('RETURNING');
  const hit = (ok: boolean, set: Record<string, unknown>, ret: unknown) => {
    if (!ok || !guardsHold(q, r)) return [];
    Object.assign(r, set);
    return returning ? [ret] : [];
  };
  if (q.startsWith("UPDATE test_attempts SET grading_status = 'grading'")) {
    return hit(
      v[0] === r.id && v[1] === r.learner_id,
      { grading_status: 'grading', grading_locked_until: Date.now() + 45_000 },
      { item_feedback: clone(r.item_feedback), item_scores: clone(r.item_scores) },
    );
  }
  if (q.startsWith('UPDATE test_attempts SET item_feedback')) {
    return hit(
      v[2] === r.id && v[3] === r.learner_id,
      {
        item_feedback: JSON.parse(String(v[0])),
        item_scores: JSON.parse(String(v[1])),
        grading_status: 'pending',
        grading_locked_until: null,
      },
      { id: r.id },
    );
  }
  if (q.startsWith('UPDATE test_attempts SET score =')) {
    return hit(
      v[7] === r.id,
      { score: v[0], passed: v[1], grading_status: 'complete', grading_locked_until: null },
      { id: r.id },
    );
  }
  const release =
    "UPDATE test_attempts SET grading_status = 'pending', grading_locked_until = NULL";
  if (q.startsWith(release)) {
    return hit(v[0] === r.id, { grading_status: 'pending', grading_locked_until: null }, {});
  }
  if (q.startsWith("UPDATE test_attempts SET grading_status = 'needs_human'")) {
    return hit(
      v[2] === r.id && v[3] === r.learner_id,
      { grading_status: 'needs_human', grading_locked_until: null },
      { id: r.id },
    );
  }
  throw new Error(`fake db: unmodelled UPDATE: ${q}`);
}
vi.mock('@neondatabase/serverless', () => ({ neonConfig: {}, neon: () => fakeSql }));

const ID = '00000000-0000-4000-8000-000000000143';
const graded = (id: string) => ({
  item_id: id,
  status: 'graded',
  retries: 0,
  process_score: 0.9,
  points_available: 20,
});
function seed(over: Partial<Row> = {}, items = ['o1']): void {
  h.row = {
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
    questions: items.map((id) => ({ id, stem: 's', topic: 't1', total_points: 20 })),
    answers: items.map((id) => ({ item_id: id, chosen: 'steps' })),
    grading_status: 'pending',
    item_feedback: {},
    item_scores: {},
    open_item_ids: items,
    grading_locked_until: null,
    ...over,
  };
}
/** What teacherUpdateTestAttempt writes (test-attempts.ts): grade -> complete, reopen -> reopened. */
const teacherGrade = (r: Record<string, unknown>) =>
  Object.assign(r, { grading_status: 'complete', score: 0.55, passed: false });
const teacherReopen = (r: Record<string, unknown>) =>
  Object.assign(r, { grading_status: 'reopened', passed: false });

let mod: typeof import('./assessment-grading');
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://placeholder.invalid/db'; // placeholder; neon is mocked
  mod = await import('./assessment-grading');
});
beforeEach(() => {
  Object.assign(h.counts, { grader: 0, onPassed: 0, released: 0, needsHuman: 0 });
  h.graderStatus = 'graded';
  h.duringGrade = null;
  h.before = null;
  stale = null;
  slots = 0;
  statements.length = 0;
});
const onPassed = async () => {
  h.counts.onPassed += 1;
  return true;
};
async function run() {
  const v = await mod.gradeNextOpenItem('L1', ID, { onPassed });
  for (let i = 0; i < 10; i += 1) await tick();
  return v;
}
const noFollowUp = () =>
  expect(h.counts).toMatchObject({ onPassed: 0, released: 0, needsHuman: 0 });
/** statements sent after the after-grade write: a lost write must stop there (no flip / release) */
const afterGradeWrite = () =>
  statements.slice(
    statements.findIndex((q) => q.startsWith('UPDATE test_attempts SET item_feedback')) + 1,
  );
const stoppedAfterLostWrite = () =>
  expect(
    afterGradeWrite().filter((q) =>
      /^UPDATE test_attempts SET (score =|grading_status = 'needs_human')/.test(q),
    ),
  ).toEqual([]);

describe('AS-143 path 1: a teacher action during the grader LLM call is kept', () => {
  it('teacher grade during the last item: not reset to pending, not re-finalized, no notices', async () => {
    seed();
    h.duringGrade = teacherGrade;
    const v = await run();
    expect(h.counts.grader).toBe(1);
    expect(h.row).toMatchObject({ grading_status: 'complete', score: 0.55 });
    noFollowUp();
    stoppedAfterLostWrite();
    expect(v?.grading_status).toBe('complete');
  });

  it('teacher reopen during the last item: stays reopened, no release', async () => {
    seed();
    h.duringGrade = teacherReopen;
    const v = await run();
    expect(h.row!.grading_status).toBe('reopened');
    noFollowUp();
    stoppedAfterLostWrite();
    expect(v?.grading_status).toBe('reopened');
  });

  it('teacher grade while the last retry fails: no needs_human flip, no notice', async () => {
    seed({ item_feedback: { o1: { ...graded('o1'), status: 'failed', retries: 2 } } });
    h.graderStatus = 'failed';
    h.duringGrade = teacherGrade;
    const v = await run();
    expect(h.row).toMatchObject({ grading_status: 'complete', score: 0.55 });
    noFollowUp();
    stoppedAfterLostWrite();
    expect(v?.grading_status).toBe('complete'); // not the 'needs_human' this caller computed
  });

  it('teacher reopen during item 1 of 2: not reset to pending (the cron would regrade it)', async () => {
    seed({}, ['o1', 'o2']);
    h.duringGrade = teacherReopen;
    const v = await run();
    expect(h.row!.grading_status).toBe('reopened');
    expect(h.row!.item_feedback).toEqual({});
    expect(v?.grading_status).toBe('reopened'); // not 'pending' (more grading to come)
  });

  it('claim (p-as130 guard): a teacher action before the claim stops grading (KILL evidence)', async () => {
    seed();
    h.before = {
      prefix: "UPDATE test_attempts SET grading_status = 'grading'",
      act: teacherReopen,
    };
    const v = await run();
    expect(h.counts.grader).toBe(0);
    expect(h.row!.grading_status).toBe('reopened');
    expect(v?.grading_status).toBe('pending');
    noFollowUp();
  });
});

describe('AS-143 path 2: finalizeAttempt does not overwrite reopened / needs_human', () => {
  it('fresh read of a reopened attempt whose items are all graded is not released', async () => {
    seed({
      grading_status: 'reopened',
      item_feedback: { o1: graded('o1') },
      item_scores: { o1: 0.9 },
    });
    const v = await run();
    expect(h.row!.grading_status).toBe('reopened');
    noFollowUp();
    expect(v?.grading_status).not.toBe('complete');
  });

  it('stale read: the teacher reopens just before the release statement', async () => {
    seed({ item_feedback: { o1: graded('o1') }, item_scores: { o1: 0.9 } });
    h.before = { prefix: 'UPDATE test_attempts SET score =', act: teacherReopen };
    await run();
    expect(h.row!.grading_status).toBe('reopened');
    noFollowUp();
  });

  it('stale read: an attempt already flagged needs_human is not released over', async () => {
    seed({ item_feedback: { o1: graded('o1') }, item_scores: { o1: 0.9 } });
    h.before = {
      prefix: 'UPDATE test_attempts SET score =',
      act: (r) => Object.assign(r, { grading_status: 'needs_human' }),
    };
    await run();
    expect(h.row!.grading_status).toBe('needs_human');
    noFollowUp();
  });
});

describe('AS-143 uncontended grading is unchanged', () => {
  it('one item: graded, released once, onPassed once', async () => {
    seed();
    const v = await run();
    expect(h.counts).toMatchObject({ grader: 1, onPassed: 1, released: 1, needsHuman: 0 });
    expect(h.row!.grading_status).toBe('complete');
    expect(v?.grading_status).toBe('complete');
  });

  it('two items: first call grades o1 and leaves pending, second call grades o2 and releases', async () => {
    seed({}, ['o1', 'o2']);
    expect((await run())?.grading_status).toBe('pending');
    expect(h.row!.grading_status).toBe('pending');
    expect((await run())?.grading_status).toBe('complete');
    expect(h.counts).toMatchObject({ grader: 2, released: 1 });
  });

  it('last retry fails with no teacher action: flips to needs_human with 1 notice', async () => {
    seed({ item_feedback: { o1: { ...graded('o1'), status: 'failed', retries: 2 } } });
    h.graderStatus = 'failed';
    await run();
    expect(h.row!.grading_status).toBe('needs_human');
    expect(h.counts.needsHuman).toBe(1);
  });
});
