/**
 * AS-146: a weekly gate finalized as passed by the cron drain (drainPendingGradeAttempts,
 * /api/cron/grade-attempts) must complete the week and advance the plan once, like the learner
 * poll (continueWeeklyQuizGrading). Real drain + gradeNextOpenItem + finalizeAttempt + the
 * weekly-quiz pass hook against a statement-level fake neon (test_attempts with the WHERE guards
 * the code sends, plan_weeks for markWeekCompleted's compare-and-set, concept_mastery for the
 * AS-145 claim). advanceRollingPlanWindow is counted (its own race guard is AS-135's); since
 * AS-152 it completes the week itself (completeWeek), markWeekCompleted only as the fallback.
 * No DB, no network, no LLM.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const h = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  week: 'active',
  counts: { advance: 0, persona: 0, released: 0, weekCompleted: 0, weekTries: 0, mastery: 0 },
  processScore: 0.9,
  unmodelled: [] as string[],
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
      await new Promise((r) => setTimeout(r, 5)); // slow LLM call
      return {
        item_id: args.item_id,
        status: 'graded',
        retries: args.prior_retries,
        strengths: '',
        steps_present: '',
        steps_skipped: '',
        logic: '',
        material_anchoring: '',
        points_earned: Math.round(h.processScore * args.points_available),
        points_available: args.points_available,
        process_score: h.processScore,
        next_fix: '',
      };
    },
  };
});
vi.mock('@/lib/neon-db', () => ({
  getLearnerProfile: async () => null,
  advanceRollingPlanWindow: async (
    _learnerId: string,
    opts?: { completeWeek?: { planId: string; weekNumber: number } },
  ) => {
    // AS-152: with completeWeek the advance completes the still-active week in its own write
    // (a week completion try, like markWeekCompleted's compare-and-set).
    const cw = opts?.completeWeek;
    if (cw) {
      h.counts.weekTries += 1;
      const r = h.row!;
      if (cw.planId !== r.plan_id || cw.weekNumber !== r.week_num || h.week !== 'active') {
        return { advanced: false, plan: null };
      }
      h.week = 'completed';
      h.counts.weekCompleted += 1;
    }
    h.counts.advance += 1;
    return { advanced: true, plan: null, completedWeek: Boolean(cw) };
  },
  appendLearnerPersonaLine: async () => {
    h.counts.persona += 1;
  },
}));
vi.mock('@/lib/attempt-release-notify', () => ({
  notifyAttemptReleased: async () => {
    h.counts.released += 1;
  },
  notifyAttemptNeedsHuman: async () => {},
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
let slots = 0;

/** WHERE guards on test_attempts beyond id/learner: only the ones present in the SQL apply. */
function guardsHold(q: string, r: Record<string, unknown>): boolean {
  const where = q.slice(q.lastIndexOf(' WHERE '));
  const allow = /grading_status IN \(([^)]*)\)/.exec(where);
  const listed = allow?.[1]!.split(',').map((x) => x.trim());
  if (listed && !listed.includes(`'${String(r.grading_status)}'`)) return false;
  if (where.includes("grading_status = 'complete'") && r.grading_status !== 'complete') {
    return false;
  }
  if (where.includes("AND grading_status = 'grading'") && r.grading_status !== 'grading') {
    return false;
  }
  const lock = r.grading_locked_until as number | null;
  if (where.includes('grading_locked_until < NOW()') && lock !== null && lock >= Date.now()) {
    return false;
  }
  return true;
}

async function fakeSql(strings: TemplateStringsArray, ...v: unknown[]): Promise<unknown[]> {
  const q = norm(strings.join('$'));
  await tick();
  const r = h.row!;
  if (/^(CREATE|ALTER|INSERT INTO grading_slots)/.test(q)) return [];
  if (q.startsWith('UPDATE grading_slots SET active = active + 1')) {
    if (slots < Number(v[0])) return [{ active: (slots += 1) }];
    return [];
  }
  if (q.startsWith('UPDATE grading_slots')) {
    slots = Math.max(0, slots - 1);
    return [];
  }
  if (q.startsWith('SELECT') && q.includes('FROM test_attempts')) {
    return guardsHold(q, r) ? [clone(r)] : [];
  }
  if (q.startsWith("UPDATE plan_weeks pw SET status = 'completed'")) {
    // markWeekCompleted: plan id, learner id, week number; only an 'active' week
    h.counts.weekTries += 1;
    const hit = v[0] === r.plan_id && v[1] === r.learner_id && v[2] === r.week_num;
    if (!hit || h.week !== 'active') return [];
    h.week = 'completed';
    h.counts.weekCompleted += 1;
    return [{ id: 'w2' }];
  }
  if (q.startsWith('UPDATE weekly_quizzes_ai')) return [];
  if (q.startsWith('INSERT INTO concept_mastery')) {
    h.counts.mastery += 1;
    return [];
  }
  if (q.startsWith('WITH claimed AS ( UPDATE test_attempts SET feedback')) {
    // AS-147 once-per-attempt mastery: claim + upserts of the row's per_topic in one statement
    const fb = (r.feedback ?? {}) as Record<string, unknown>;
    if (r.grading_status !== 'complete' || 'mastery_applied_at' in fb) return [{ applied: 0 }];
    r.feedback = { ...fb, mastery_applied_at: 'now' };
    const n = Object.keys((r.per_topic ?? {}) as Record<string, unknown>).length;
    h.counts.mastery += n;
    return [{ applied: n }];
  }
  if (!q.startsWith('UPDATE test_attempts')) {
    h.unmodelled.push(q);
    return [];
  }
  const ret = q.includes('RETURNING');
  const hit = (set: Record<string, unknown>, out: unknown) => {
    if (!guardsHold(q, r)) return [];
    Object.assign(r, set);
    return ret ? [out] : [];
  };
  if (q.startsWith("UPDATE test_attempts SET grading_status = 'grading'")) {
    return hit(
      { grading_status: 'grading', grading_locked_until: Date.now() + 45_000 },
      { item_feedback: clone(r.item_feedback), item_scores: clone(r.item_scores) },
    );
  }
  if (q.startsWith('UPDATE test_attempts SET item_feedback')) {
    return hit(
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
      {
        score: v[0],
        passed: v[1],
        per_topic: JSON.parse(String(v[2])),
        grading_status: 'complete',
        grading_locked_until: null,
        feedback: { process_review: true },
      },
      { id: r.id },
    );
  }
  if (q.startsWith('UPDATE test_attempts SET feedback')) {
    // AS-145 once-per-attempt mastery claim
    const fb = (r.feedback ?? {}) as Record<string, unknown>;
    if (!guardsHold(q, r) || 'mastery_applied_at' in fb) return [];
    r.feedback = { ...fb, mastery_applied_at: 'now' };
    return [{ id: r.id }];
  }
  if (q.startsWith("UPDATE test_attempts SET grading_status = 'pending'")) {
    return hit({ grading_status: 'pending', grading_locked_until: null }, {});
  }
  if (q.startsWith("UPDATE test_attempts SET grading_status = 'needs_human'")) {
    return hit({ grading_status: 'needs_human', grading_locked_until: null }, { id: r.id });
  }
  h.unmodelled.push(q);
  return [];
}
vi.mock('@neondatabase/serverless', () => ({ neonConfig: {}, neon: () => fakeSql }));

const ID = '00000000-0000-4000-8000-000000000146';
function seed(over: Record<string, unknown> = {}): void {
  h.row = {
    id: ID,
    learner_id: 'L1',
    kind: 'weekly_gate',
    plan_id: 'p1',
    week_num: 2,
    quiz_id: null,
    locale: 'he',
    score: 0,
    passed: false,
    pass_threshold: 0.75,
    per_topic: {},
    weak_concepts: [],
    questions: [{ id: 'o1', stem: 's', topic: 't1', total_points: 20 }],
    answers: [{ item_id: 'o1', chosen: 'steps' }],
    grading_status: 'pending',
    item_feedback: {},
    item_scores: {},
    open_item_ids: ['o1'],
    grading_locked_until: null,
    feedback: null,
    ...over,
  };
}

let grading: typeof import('./assessment-grading');
let wq: typeof import('./weekly-quiz');
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://placeholder.invalid/db'; // placeholder; neon is mocked
  grading = await import('./assessment-grading');
  wq = await import('./weekly-quiz');
}, 60_000); // weekly-quiz pulls in kg-data.json and the quiz builders
beforeEach(() => {
  Object.assign(h.counts, {
    advance: 0,
    persona: 0,
    released: 0,
    weekCompleted: 0,
    weekTries: 0,
    mastery: 0,
  });
  h.week = 'active';
  h.processScore = 0.9;
  h.unmodelled.length = 0;
  slots = 0;
  seed();
});
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await tick();
};
const cron = async () => {
  const out = await grading.drainPendingGradeAttempts(8);
  await settle();
  return out;
};
const poll = async () => {
  const out = await wq.continueWeeklyQuizGrading('L1', ID);
  await settle();
  return out;
};

describe('AS-146 cron-finalized weekly gate runs the pass hook once', () => {
  it('cron pass completes the week and advances the plan exactly once', async () => {
    const out = await cron();
    expect(out.released).toBe(1);
    expect(h.row!.grading_status).toBe('complete');
    expect(h.row!.passed).toBe(true);
    expect(h.week).toBe('completed');
    expect(h.counts).toMatchObject({
      weekTries: 1,
      weekCompleted: 1,
      advance: 1,
      persona: 1,
      released: 1,
      mastery: 1, // AS-147: the cron applies the topic mastery once, with no learner poll
    });
    expect(h.unmodelled).toEqual([]);
  });

  it('a learner poll after the cron pass adds no second advance, and applies mastery once', async () => {
    await cron();
    const v = await poll();
    expect(v?.grading_status).toBe('complete');
    await poll();
    expect(h.counts).toMatchObject({
      weekTries: 1,
      weekCompleted: 1,
      advance: 1,
      released: 1,
      mastery: 1,
    });
  });

  it('cron and a concurrent learner poll: one finalize, one week completion, one advance', async () => {
    await Promise.all([cron(), poll()]);
    await settle();
    expect(h.row!.grading_status).toBe('complete');
    expect(h.counts).toMatchObject({
      weekTries: 1,
      weekCompleted: 1,
      advance: 1,
      released: 1,
      mastery: 1,
    });
  });

  it('a failing cron grade completes no week and advances nothing', async () => {
    h.processScore = 0.2;
    await cron();
    expect(h.row!.grading_status).toBe('complete');
    expect(h.row!.passed).toBe(false);
    expect(h.week).toBe('active');
    expect(h.counts).toMatchObject({
      weekTries: 0,
      weekCompleted: 0,
      advance: 0,
      persona: 0,
      released: 1,
      mastery: 1, // like the learner poll: mastery for any complete attempt, pass or fail
    });
  });

  it('a non-gate attempt passed by cron touches no plan week, even with a plan id on the row', async () => {
    seed({ kind: 'mock_exam' });
    await cron();
    expect(h.row!.passed).toBe(true);
    expect(h.counts).toMatchObject({
      weekTries: 0,
      weekCompleted: 0,
      advance: 0,
      persona: 0,
      released: 1,
      mastery: 1, // like the learner poll: mastery for any complete attempt, pass or fail
    });
  });

  it('AS-147: cron-only (no learner poll) applies mastery exactly once; a second drain adds none', async () => {
    await cron();
    await cron();
    expect(h.counts.mastery).toBe(1);
    expect((h.row!.feedback as Record<string, unknown>).mastery_applied_at).toBe('now');
  });
});
