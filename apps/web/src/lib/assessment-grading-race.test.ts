/**
 * AS-130: two or more concurrent gradeNextOpenItem calls on one attempt must grade each open
 * item once and release (finalize) the attempt once. Fake neon models test_attempts and
 * grading_slots at statement granularity: every statement yields to the event loop (a network
 * round trip), then applies atomically, honouring the WHERE predicates the code actually sends
 * (status / lock-expiry guards) and RETURNING. No DB, no network, no LLM.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const counts = { grader: 0, onPassed: 0, released: 0, needsHuman: 0 };
vi.mock('@/lib/process-grader', async (orig) => {
  const actual = await orig<typeof import('@/lib/process-grader')>();
  return {
    ...actual,
    gradeOpenItemProcess: async (args: { item_id: string; prior_retries: number; points_available: number }) => {
      counts.grader += 1;
      await new Promise((r) => setTimeout(r, 5)); // slow LLM call
      return {
        item_id: args.item_id, status: 'graded', retries: args.prior_retries, strengths: '', steps_present: '',
        steps_skipped: '', logic: '', material_anchoring: '', points_earned: 18,
        points_available: args.points_available, process_score: 0.9, next_fix: '',
      };
    },
  };
});
vi.mock('@/lib/neon-db', () => ({ getLearnerProfile: async () => null }));
vi.mock('@/lib/attempt-release-notify', () => ({
  notifyAttemptReleased: async () => { counts.released += 1; },
  notifyAttemptNeedsHuman: async () => { counts.needsHuman += 1; },
}));
vi.mock('./learner-xp', () => ({
  XP_REWARDS: { gate_pass: 0, quiz_pass: 0 }, awardXp: async () => {}, gateSourceId: (s: string) => s,
  quizPassSourceId: (s: string) => s, maybeAwardStreakXp: async () => {},
}));

type Row = Record<string, unknown> & { grading_status: string; grading_locked_until: number | null };
const db: { row: Row | null; slots: number; statements: string[]; slotDelays: number[] } = { row: null, slots: 0, statements: [], slotDelays: [] };
const norm = (q: string) => q.replace(/\s+/g, ' ').trim();
const tick = () => new Promise((r) => setTimeout(r, 0));
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** WHERE guards on test_attempts beyond id/learner: only the ones present in the SQL apply. */
function guardsHold(q: string, r: Row): boolean {
  if (q.includes("grading_status IN ('pending', 'grading')") && !['pending', 'grading'].includes(r.grading_status)) return false;
  if (q.includes("grading_status <> 'complete'") && r.grading_status === 'complete') return false;
  if (q.includes("AND grading_status = 'grading'") && r.grading_status !== 'grading') return false;
  if (q.includes('grading_locked_until IS NULL OR grading_locked_until < NOW()')
    && r.grading_locked_until !== null && r.grading_locked_until >= Date.now()) return false;
  return true;
}

vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const q = norm(strings.join('$'));
    await tick();
    db.statements.push(q);
    const r = db.row;
    if (/^(CREATE|ALTER|INSERT INTO grading_slots)/.test(q)) return [];
    if (q.startsWith('UPDATE grading_slots SET active = active + 1')) {
      const d = db.slotDelays.shift() ?? 0; // a slow round trip for this caller
      if (d) await new Promise((res) => setTimeout(res, d));
      if (db.slots < Number(v[0])) { db.slots += 1; return [{ active: db.slots }]; }
      return [];
    }
    if (q.startsWith('UPDATE grading_slots')) { db.slots = Math.max(0, db.slots - 1); return []; }
    if (!r) return [];
    if (q.startsWith('SELECT') && q.includes('FROM test_attempts')) {
      return v[0] === r.id && v[1] === r.learner_id ? [clone(r)] : [];
    }
    if (!q.startsWith('UPDATE test_attempts')) throw new Error(`fake db: unmodelled statement: ${q}`);
    const returning = q.includes('RETURNING');
    if (q.startsWith("UPDATE test_attempts SET grading_status = 'grading'")) {
      if (v[0] !== r.id || v[1] !== r.learner_id || !guardsHold(q, r)) return [];
      r.grading_status = 'grading';
      r.grading_locked_until = Date.now() + 45_000;
      return returning ? [{ item_feedback: clone(r.item_feedback), item_scores: clone(r.item_scores) }] : [];
    }
    if (q.startsWith('UPDATE test_attempts SET item_feedback')) {
      if (v[2] !== r.id || v[3] !== r.learner_id || !guardsHold(q, r)) return [];
      Object.assign(r, { item_feedback: JSON.parse(String(v[0])), item_scores: JSON.parse(String(v[1])), grading_status: 'pending', grading_locked_until: null });
      return returning ? [{ id: r.id }] : [];
    }
    if (q.startsWith('UPDATE test_attempts SET score =')) {
      if (v[7] !== r.id || !guardsHold(q, r)) return [];
      Object.assign(r, { score: v[0], passed: v[1], grading_status: 'complete', grading_locked_until: null });
      return returning ? [{ id: r.id }] : [];
    }
    if (q.startsWith("UPDATE test_attempts SET grading_status = 'pending', grading_locked_until = NULL")) {
      if (v[0] !== r.id || v[1] !== r.learner_id || !guardsHold(q, r)) return [];
      Object.assign(r, { grading_status: 'pending', grading_locked_until: null });
      return [];
    }
    if (q.startsWith("UPDATE test_attempts SET grading_status = 'needs_human'")) {
      Object.assign(r, { grading_status: 'needs_human', grading_locked_until: null });
      return [];
    }
    throw new Error(`fake db: unmodelled UPDATE: ${q}`);
  },
}));

const ID = '00000000-0000-4000-8000-000000000130';
function seed(over: Partial<Row> = {}): void {
  db.row = {
    id: ID, learner_id: 'L1', kind: 'quiz', plan_id: null, week_num: null, quiz_id: 'q1', locale: 'en',
    score: 0, passed: false, pass_threshold: 0.75, per_topic: {}, weak_concepts: [],
    questions: [{ id: 'o1', stem: 'show work', topic: 't1', total_points: 20 }],
    answers: [{ item_id: 'o1', chosen: 'my steps' }],
    grading_status: 'pending', item_feedback: {}, item_scores: {}, open_item_ids: ['o1'],
    grading_locked_until: null, ...over,
  };
}

let mod: typeof import('./assessment-grading');
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://placeholder.invalid/db'; // placeholder; neon is mocked
  mod = await import('./assessment-grading');
});
beforeEach(() => {
  Object.assign(counts, { grader: 0, onPassed: 0, released: 0, needsHuman: 0 });
  db.slots = 0;
  db.statements = [];
  db.slotDelays = [];
});

const onPassed = async () => { counts.onPassed += 1; return true; };
const fire = (n: number) => Promise.all(Array.from({ length: n }, () => mod.gradeNextOpenItem('L1', ID, { onPassed })));

describe('AS-130 concurrent grade calls on one attempt', () => {
  it('3 concurrent calls grade the open item once and release the attempt once', async () => {
    seed();
    const views = await fire(3);
    expect(counts.grader).toBe(1);
    expect(counts.onPassed).toBe(1);
    expect(counts.released).toBe(1);
    expect(db.row!.grading_status).toBe('complete');
    expect(views.filter((x) => x?.grading_status === 'complete')).toHaveLength(1);
    expect(db.slots).toBe(0); // every slot released
  });

  it('2 concurrent polls after the last item is graded finalize once (no double onPassed / release)', async () => {
    seed({ item_feedback: { o1: { item_id: 'o1', status: 'graded', retries: 0, process_score: 0.9, points_available: 20 } }, item_scores: { o1: 0.9 } });
    await fire(2);
    expect(counts.grader).toBe(0);
    expect(counts.onPassed).toBe(1);
    expect(counts.released).toBe(1);
    expect(db.row!.grading_status).toBe('complete');
  });

  it('an attempt under a live grading lock is not graded again; an expired lock is reclaimed', async () => {
    seed({ grading_status: 'grading', grading_locked_until: Date.now() + 30_000 });
    const [v] = await fire(1);
    expect(counts.grader).toBe(0);
    expect(v?.grading_status).toBe('pending');
    seed({ grading_status: 'grading', grading_locked_until: Date.now() - 1_000 });
    await fire(1);
    expect(counts.grader).toBe(1);
    expect(db.row!.grading_status).toBe('complete');
  });

  it('a caller with a stale snapshot (loaded before another caller graded the item) does not regrade it', async () => {
    // two open items: A grades o1 and leaves the attempt pending; B loaded the row before that,
    // and its slot round trip outlasts A's grade, so B's snapshot still says "next = o1".
    seed({
      questions: [{ id: 'o1', stem: 's1', topic: 't1', total_points: 20 }, { id: 'o2', stem: 's2', topic: 't1', total_points: 20 }],
      answers: [{ item_id: 'o1', chosen: 'a1' }, { item_id: 'o2', chosen: 'a2' }],
      open_item_ids: ['o1', 'o2'],
    });
    db.slotDelays = [0, 40];
    await fire(2);
    expect(counts.grader).toBe(1); // o1 graded once; o2 waits for the next poll
    expect(db.row!.grading_status).toBe('pending');
    expect(Object.keys(db.row!.item_feedback as object)).toEqual(['o1']);
    expect(db.row!.grading_locked_until).toBeNull();
  });

  it('a single call still grades and releases (no regression)', async () => {
    seed();
    const [v] = await fire(1);
    expect(counts.grader).toBe(1);
    expect(counts.released).toBe(1);
    expect(v?.grading_status).toBe('complete');
  });
});
