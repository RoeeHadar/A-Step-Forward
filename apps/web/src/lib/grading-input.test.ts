import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { joinSectionAnswers, stemWithParts } from './assessment-grading-logic';

/** What the AI grader is really sent. The database and the model are fake. */
const db = vi.hoisted(() => ({ quiz: {} as Record<string, unknown>, stored: [] as unknown[] }));
const model = vi.hoisted(() => ({ reply: vi.fn() }));

vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const q = parts.join('?').replace(/\s+/g, ' ');
    if (/FROM (custom_quizzes|weekly_quizzes_ai)/.test(q)) return [db.quiz];
    if (q.includes('INSERT INTO test_attempts')) {
      db.stored.push(...values);
      return [{ id: 'a1' }];
    }
    return [];
  },
}));
vi.mock('@/lib/attempt-release-notify', () => ({
  notifyAttemptReleased: vi.fn(), notifyAttemptNeedsHuman: vi.fn(),
}));
vi.mock('@/lib/llm-provider', () => ({ llmCompleteJson: model.reply }));

const PARTS = ['א', 'ב', 'ג'].map((label) => ({
  label, body_he: `משימה ${label}`, body_en: `task ${label}`, points: 8,
}));

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://u:p@example.test/db');
  await import('./custom-quiz');
  await import('./weekly-quiz');
  await import('./process-grader');
}, 60_000);
beforeEach(() => {
  db.stored = [];
  model.reply.mockReset().mockResolvedValue({ json: { points_earned: 5 } });
});
afterEach(() => vi.unstubAllEnvs());

const storedText = () => db.stored.filter((v) => typeof v === 'string').join('\n');

describe('the grader sees the whole question', () => {
  it('stores the sub-questions of a custom quiz with the attempt', async () => {
    db.quiz = {
      id: 'z', concepts: [],
      questions: [{ id: 'q1', kind: 'open', concept_id: 'c', stem_he: 'נתון', stem_en: 'given', parts: PARTS }],
    };
    const { submitCustomQuizForUser } = await import('./custom-quiz');
    await submitCustomQuizForUser('l1', 'z', [{ item_id: 'q1', chosen: 'x' }], 'he');
    for (const p of PARTS) expect(storedText()).toContain(p.body_he);
  });

  it('stores the sub-questions of an AI-written weekly question', async () => {
    db.quiz = {
      id: 'w', user_id: 'l1', plan_id: 'p', week_num: 1, locale: 'he',
      questions: [{
        id: 'q1', kind: 'open', topic: 'c', subject: 'math', stem: 'נתון', source: 'llm_fallback',
        parts: PARTS.map((p) => ({ label: p.label, body: p.body_he, points: p.points })),
      }],
    };
    const { submitWeeklyQuizForUser } = await import('./weekly-quiz');
    await submitWeeklyQuizForUser('l1', 'w', {
      week_num: 1, answers: [{ item_id: 'q1', chosen: 'x' }],
    } as never);
    for (const p of PARTS) expect(storedText()).toContain(p.body_he);
  });

  it('sends the end of a long question and a long model answer', async () => {
    const { gradeOpenItemProcess } = await import('./process-grader');
    await gradeOpenItemProcess({
      item_id: 'q1', response: 'x',
      stem: `${'s'.repeat(2500)}STEM-END`, model_answer: `${'m'.repeat(2500)}ANSWER-END`,
    });
    const asked = JSON.stringify(model.reply.mock.calls[0]);
    expect(asked).toContain('STEM-END');
    expect(asked).toContain('ANSWER-END');
  });
});

describe('stemWithParts', () => {
  it('leaves out parts the stem already contains', () => {
    const stem = 'given\n\n**(a)** (8 pts)\ntask a';
    expect(stemWithParts(stem, [{ label: 'a', body: 'task a', points: 8 }], 'en')).toBe(stem);
  });
  it('adds label, points and text', () => {
    expect(stemWithParts('given', [{ label: 'a', body: 'task a', points: 8 }], 'en')).toBe(
      'given\n\n**(a)** (8 pts)\ntask a',
    );
  });
});

describe('joinSectionAnswers', () => {
  const labels = ['א', 'ב', 'ג'];
  it('keeps the question order and says which sections were left empty', () => {
    expect(joinSectionAnswers(labels, { ג: ' x=2 ', א: 'y=1\ny=3' }, 'he')).toBe(
      '(א)\ny=1\ny=3\n\n(ב)\nלא נענה\n\n(ג)\nx=2',
    );
  });
  it('is empty when no section was answered, so the question counts as unanswered', () => {
    expect(joinSectionAnswers(labels, { א: '  ' }, 'he')).toBe('');
    expect(joinSectionAnswers(labels, undefined, 'en')).toBe('');
  });
});
