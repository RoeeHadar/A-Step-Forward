/**
 * AS-145: a learner poll (POST /api/quiz/grade-next -> continueWeeklyQuizGrading) of an attempt
 * that is already complete must not re-apply the quiz's topic mastery. The real
 * continueWeeklyQuizGrading and gradeNextOpenItem run against a fake neon that models
 * test_attempts, concept_mastery (the ON CONFLICT upsert as written) and the WHERE guards the code
 * sends, at statement granularity (each statement yields, then applies atomically).
 * No DB, no network, no LLM.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./neon-db', () => ({
  advanceRollingPlanWindow: async () => ({ advanced: false }),
  appendLearnerPersonaLine: async () => {},
  getLearnerProfile: async () => null,
}));
vi.mock('@/lib/neon-db', () => ({ getLearnerProfile: async () => null }));

type Mastery = { score: number; data_points: number; last_activity: number };
const h = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  mastery: new Map<string, { score: number; data_points: number; last_activity: number }>(),
  writes: 0,
  clock: 0,
  unmodelled: [] as string[],
  /** teacher action that commits just before the mastery claim */
  beforeClaim: null as ((r: Record<string, unknown>) => void) | null,
}));

const norm = (q: string) => q.replace(/\s+/g, ' ').trim();
const tick = () => new Promise((r) => setTimeout(r, 0));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

async function fakeSql(strings: TemplateStringsArray, ...v: unknown[]): Promise<unknown[]> {
  const q = norm(strings.join('$'));
  await tick();
  const r = h.row!;
  if (/^(CREATE|ALTER|INSERT INTO grading_slots)/.test(q)) return [];
  if (q.startsWith('SELECT') && q.includes('FROM test_attempts')) return [clone(r)];
  if (q.startsWith('UPDATE weekly_quizzes_ai')) return [];
  if (q.startsWith('INSERT INTO concept_mastery')) {
    // weekly-quiz.ts updateTopicMasteryFromQuiz: score = EXCLUDED.score, last_activity = NOW()
    const key = `${String(v[0])}|${String(v[1])}`;
    const cur = h.mastery.get(key);
    h.clock += 1;
    h.writes += 1;
    if (cur) Object.assign(cur, { score: Number(v[2]), last_activity: h.clock });
    else h.mastery.set(key, { score: Number(v[2]), data_points: 1, last_activity: h.clock });
    return [];
  }
  if (q.startsWith('UPDATE test_attempts SET feedback')) {
    h.beforeClaim?.(r);
    h.beforeClaim = null;
    if (v.includes(r.id) === false || v.includes(r.learner_id) === false) return [];
    if (q.includes("grading_status = 'complete'") && r.grading_status !== 'complete') return [];
    const fb = (r.feedback ?? {}) as Record<string, unknown>;
    if (q.includes("? 'mastery_applied_at')") && 'mastery_applied_at' in fb) return [];
    r.feedback = { ...fb, mastery_applied_at: new Date(0).toISOString() };
    return q.includes('RETURNING') ? [{ id: r.id }] : [];
  }
  h.unmodelled.push(q);
  return [];
}
vi.mock('@neondatabase/serverless', () => ({ neonConfig: {}, neon: () => fakeSql }));

const ID = '00000000-0000-4000-8000-000000000145';
function seed(over: Record<string, unknown> = {}): void {
  h.row = {
    id: ID,
    learner_id: 'L1',
    kind: 'weekly_gate',
    plan_id: 'p1',
    week_num: 2,
    quiz_id: 'q1',
    locale: 'en',
    score: 0.75,
    passed: true,
    pass_threshold: 0.75,
    per_topic: { t1: 0.5, t2: 1 },
    weak_concepts: [],
    questions: [],
    answers: [],
    grading_status: 'complete',
    item_feedback: {},
    item_scores: {},
    open_item_ids: [],
    feedback: { process_review: true },
    ...over,
  };
}
/** What applyPracticeMasteryUpdate (neon-db.ts) does to concept_mastery for a correct answer. */
function practice(concept: string, correct: boolean): void {
  const m = h.mastery.get(`L1|${concept}`)!;
  const s = correct ? 0.75 : 0.35;
  h.clock += 1;
  Object.assign(m, {
    score: (m.score * m.data_points + s) / (m.data_points + 1),
    data_points: m.data_points + 1,
    last_activity: h.clock,
  });
}
const snap = (): Record<string, Mastery> => Object.fromEntries(clone([...h.mastery.entries()]));

let mod: typeof import('./weekly-quiz');
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://placeholder.invalid/db'; // placeholder; neon is mocked
  mod = await import('./weekly-quiz');
}, 60_000); // weekly-quiz pulls in kg-data.json and the quiz builders
beforeEach(() => {
  h.mastery.clear();
  h.writes = 0;
  h.clock = 0;
  h.unmodelled.length = 0;
  h.beforeClaim = null;
  seed();
});
const poll = () => mod.continueWeeklyQuizGrading('L1', ID);

describe('AS-145 topic mastery is applied once per attempt', () => {
  it('first poll of a complete attempt applies each topic once (uncontended path unchanged)', async () => {
    const res = await poll();
    expect(res?.grading_status).toBe('complete');
    expect(res?.per_topic).toEqual({ t1: 0.5, t2: 1 });
    expect(h.writes).toBe(2);
    expect(snap()).toEqual({
      'L1|t1': { score: 0.5, data_points: 1, last_activity: 1 },
      'L1|t2': { score: 1, data_points: 1, last_activity: 2 },
    });
    expect(h.unmodelled).toEqual([]);
  });

  it('a second sequential poll changes no mastery row (score, data_points, last_activity)', async () => {
    await poll();
    const after1 = snap();
    const res2 = await poll();
    expect(res2?.grading_status).toBe('complete');
    expect(res2?.score).toBe(0.75);
    expect(h.writes).toBe(2);
    expect(snap()).toEqual(after1);
  });

  it('two concurrent polls apply the topics once in total', async () => {
    const [a, b] = await Promise.all([poll(), poll()]);
    expect([a?.grading_status, b?.grading_status]).toEqual(['complete', 'complete']);
    expect(h.writes).toBe(2);
    expect(snap()['L1|t1']).toEqual({
      score: 0.5,
      data_points: 1,
      last_activity: expect.any(Number),
    });
  });

  it('a later poll does not overwrite practice done since the attempt completed', async () => {
    await poll();
    practice('t1', true); // (0.5 * 1 + 0.75) / 2
    const afterPractice = snap();
    expect(afterPractice['L1|t1']!.score).toBeCloseTo(0.625);
    await poll();
    expect(snap()).toEqual(afterPractice);
  });

  it('an attempt that is not complete yet does not burn the once-per-attempt claim', async () => {
    seed({ grading_status: 'needs_human' });
    await poll();
    expect(h.writes).toBe(0);
    expect((h.row!.feedback as Record<string, unknown>).mastery_applied_at).toBeUndefined();
  });

  it('a teacher reopen that lands before the claim gets no mastery from this attempt', async () => {
    h.beforeClaim = (r) => Object.assign(r, { grading_status: 'reopened', passed: false });
    await poll();
    expect(h.writes).toBe(0);
    expect((h.row!.feedback as Record<string, unknown>).mastery_applied_at).toBeUndefined();
  });
});
