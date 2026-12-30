import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  session: {} as Record<string, unknown>,
  grade: vi.fn(),
  update: vi.fn(),
  lesson: vi.fn(),
  custom: vi.fn(),
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'made-up' }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/process-grader', () => ({ gradeOpenItemProcess: m.grade }));
vi.mock('@/lib/learner-xp', () => ({ awardXp: async () => undefined }));
vi.mock('@/lib/neon-db', () => ({
  recordLessonAnswer: m.lesson,
  recordCustomQuizPractice: m.custom,
}));
vi.mock('@/lib/practice-session', () => ({
  getPracticeSessionForLearner: async () => m.session,
  toPracticeSessionPublic: () => ({}),
  updatePracticeSession: m.update,
}));

import { POST } from './route';

const LESSON = '00000000-0000-4000-8000-000000000001';
const QUESTION = '00000000-0000-4000-8000-000000000007';
const item = () => m.session.current_item as Record<string, unknown>;

const send = (body: Record<string, unknown> = {}) =>
  POST(
    new Request('http://x', {
      method: 'POST',
      body: JSON.stringify({ session_id: 's', item_id: 'i', answer: 'ניסיון', ...body }),
    }),
  );
const feedback = { strengths: '', steps_present: '', steps_skipped: '', logic: '', next_fix: '' };
const patch = () => m.update.mock.calls[0]![2];

beforeEach(() => {
  vi.clearAllMocks();
  m.update.mockResolvedValue({});
  m.session = {
    status: 'active',
    current_graded: false,
    hint_step: 2,
    attempted: 0,
    goal_items: 6,
    correct_count: 0,
    recent_correct: [true],
    attempt_log: [],
    version: 1,
    current_item: {
      id: 'i',
      kind: 'open',
      source: 'authored',
      lesson_id: LESSON,
      question_id: QUESTION,
      step: 'alone',
      hints: [],
      concept_id: 'logarithms',
      skill_atoms: [],
      difficulty: 'medium',
      stem_en: 'Prove it',
      stem_he: 'הוכיחו',
    },
  };
});

describe('POST /api/practice/submit', () => {
  it('does not count an answer as wrong when the checker is down', async () => {
    m.grade.mockResolvedValue({ ...feedback, status: 'failed' });
    const body = await (await send()).json();
    expect(body.feedback).toMatchObject({ grading_unavailable: true, process_score: null });
    expect(m.lesson).not.toHaveBeenCalled();
    expect(m.custom).not.toHaveBeenCalled();
    expect(patch().recent_correct).toEqual([true]);
    expect(patch().attempt_log[0]).toMatchObject({ ungraded: true, process_score: null });

    // The same answer sent again gets the same reply.
    Object.assign(m.session, { current_graded: true, attempt_log: patch().attempt_log });
    const again = await (await send()).json();
    expect(again.feedback).toMatchObject({ grading_unavailable: true, process_score: null });
  });

  it('records which question it was and how many hints were used', async () => {
    m.grade.mockResolvedValue({ ...feedback, status: 'graded', process_score: 0.2 });
    await send();
    expect(m.lesson).toHaveBeenCalledWith(expect.objectContaining({ correct: false }));
    expect(patch().recent_correct).toEqual([true, false]);
    expect(patch().attempt_log[0]).toMatchObject({
      question_id: QUESTION,
      hints_used: 2,
      step: 'alone',
    });
    expect(patch().attempt_log[0].ungraded).toBeUndefined();
    expect(Math.abs(Date.now() - Date.parse(patch().attempt_log[0].at))).toBeLessThan(10_000);
  });

  it('still records progress for a lesson that is read from the file', async () => {
    Object.assign(item(), { lesson_id: 'derivatives_chain_rule', question_id: 'q1' });
    m.grade.mockResolvedValue({ ...feedback, status: 'graded', process_score: 0.9 });
    await send();
    expect(m.lesson).not.toHaveBeenCalled();
    expect(m.custom).toHaveBeenCalledWith(expect.objectContaining({ correct: true }));
  });

  it('takes "not learned yet" as an answer, not as a mistake', async () => {
    const body = await (await send({ not_learned: true })).json();
    expect(m.grade).not.toHaveBeenCalled();
    expect(m.lesson).not.toHaveBeenCalled();
    expect(patch().recent_correct).toEqual([true]);
    expect(patch().attempt_log[0]).toMatchObject({ ungraded: true, not_learned: true });
    expect(body.feedback).toMatchObject({ grading_unavailable: false, process_score: null });
  });

  it('asks the checker only about a typed answer it cannot compare', async () => {
    Object.assign(item(), {
      kind: 'short_answer',
      stem_en: 'Differentiate',
      stem_he: 'גזרו',
      correct_answer: '2*x',
      answer_payload: { acceptable_answers: ['2*x'] },
    });
    m.grade.mockResolvedValue({ ...feedback, status: 'graded', process_score: 0.9 });
    await send({ answer: '3x' });
    expect(m.grade).not.toHaveBeenCalled();
    expect(patch().attempt_log[0]).toMatchObject({ correct: false, process_score: 0 });
    m.update.mockClear();
    await send({ answer: 'x כפול שתיים' });
    expect(m.grade).toHaveBeenCalledOnce();
    expect(patch().attempt_log[0]).toMatchObject({ correct: true });
  });

  it('records that a solved example was on screen', async () => {
    Object.assign(item(), { example_open: true });
    await send();
    expect(patch().attempt_log[0]).toMatchObject({ example_shown: true });
  });
});
