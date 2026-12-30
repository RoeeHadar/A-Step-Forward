/** A whole practice session on the real lessons, with a made-up student and no database. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  session: {} as Record<string, unknown>,
  picture: {} as Record<string, unknown>,
  ai: vi.fn(async () => null),
}));
vi.mock('server-only', () => ({}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'made-up' }) }));
vi.mock('@/lib/practice-drill-builder', () => ({ buildPracticeDrillItem: m.ai }));
vi.mock('@/lib/practice-test-overlap', () => ({ listRecentTestSourceQuestionIds: async () => [] }));
vi.mock('@/lib/student-picture-load', () => ({ loadStudentPicture: async () => m.picture }));
vi.mock('@/lib/neon-db', async () => {
  const { readFileSync } = await import('node:fs');
  const bank = JSON.parse(
    readFileSync(new URL('../../../../lib/lessons-bundle.generated.json', import.meta.url), 'utf8'),
  );
  return { fetchLessonByConceptId: async (id: string) => bank[id] ?? null };
});
vi.mock('@/lib/practice-session', () => ({
  getPracticeSessionForLearner: async () => m.session,
  listPracticeFingerprintsSeen: async () => new Set(),
  listPracticeSessionsForLearner: async () => [],
  markPracticeFingerprintSeen: async () => undefined,
  toPracticeSessionPublic: (s: unknown) => s,
  updatePracticeSession: async (_u: string, _s: string, patch: object) =>
    (m.session = { ...m.session, ...patch }),
}));

import { POST } from './route';
import type { PracticeItemSealed } from '@/lib/practice-arena';

const next = async () =>
  (await (
    await POST(new Request('http://x', { method: 'POST', body: '{"session_id":"s"}' }))
  ).json()) as { ended: boolean; session: { current_item: PracticeItemSealed } };

/** Answers every question; `right(n)` says whether the n-th answer is correct. */
async function play(right: (n: number) => boolean) {
  const items: PracticeItemSealed[] = [];
  for (let n = 0; n < 30; n++) {
    const { ended, session } = await next();
    if (ended) return items;
    const item = session.current_item;
    items.push(item);
    const correct = right(n);
    const log = m.session.attempt_log as object[];
    m.session = {
      ...m.session,
      current_graded: true,
      recent_correct: [...(m.session.recent_correct as boolean[]), correct],
      attempted: log.length + 1,
      attempt_log: [...log, { concept_id: item.concept_id, step: item.step, correct }],
    };
  }
  throw new Error('the session never ended');
}
const steps = (items: PracticeItemSealed[]) => items.map((i) => i.step);

function student(pointsGroup: string, style: string, conceptId: string) {
  m.picture = { pointsGroup, concepts: [], scope: [], howTheyLearn: { style } };
  m.session = {
    id: 's',
    status: 'active',
    queue_mode: 'default',
    goal_items: 6,
    attempted: 0,
    concept_filter: conceptId,
    focus_concept_id: conceptId,
    current_item: null,
    current_graded: true,
    attempt_log: [],
    recent_correct: [],
    seen_ids: [],
    generated_count: 0,
    version: 1,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  student('5pt', 'theory_first', 'derivatives_chain_rule');
});

describe('a practice session', () => {
  it('ends after the planned questions, with an exam question last', async () => {
    const items = await play(() => true);
    expect(steps(items)).toEqual(['warmup', 'example', 'focus', 'alone', 'alone', 'exam']);
    expect(new Set(items.map((i) => i.question_id)).size).toBe(6);
  });

  it('adds a short question after a mistake, at most twice, and still reaches the end', async () => {
    expect(steps(await play((n) => n !== 0))).toEqual([
      'warmup',
      'repair',
      'example',
      'focus',
      'alone',
      'alone',
      'exam',
    ]);
    student('5pt', 'theory_first', 'derivatives_chain_rule');
    const all = steps(await play(() => false));
    expect(all.filter((s) => s === 'repair')).toHaveLength(2);
    expect(all).toHaveLength(8);
    expect(all.at(-1)).toBe('exam');
  });

  it('gives the same question again until it is answered', async () => {
    const first = (await next()).session.current_item.id;
    expect((await next()).session.current_item.id).toBe(first);
    expect(m.session.seen_ids).toHaveLength(1);
  });

  it('opens the solved example only for the example step, and only if they like it first', async () => {
    const open = (items: PracticeItemSealed[]) =>
      items.filter((i) => i.example_open).map((i) => i.step);
    expect(open(await play(() => true))).toEqual(['example']);
    student('5pt', 'practice_first', 'derivatives_chain_rule');
    expect(open(await play(() => true))).toEqual([]);
  });
});
