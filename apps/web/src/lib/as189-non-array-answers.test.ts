/**
 * AS-189: test_attempts.answers is JSONB; every writer stores an array, but a row holding an object
 * (e.g. '{}') crashed /app/tests/<id> ("answers.map is not a function", AS-187 crawl). getTestAttempt
 * must hand the page an array (non-array -> empty), and the page must render either way.
 * Fake SQL (no DB), node environment, server render.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const st = vi.hoisted(() => ({ answers: {} as unknown }));

vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => async (strings: TemplateStringsArray) => {
    const q = strings.join('?');
    if (!/SELECT id::text, kind/.test(q)) return [];
    return [
      {
        id: '00000000-0000-4189-8000-000000000001',
        kind: 'custom_quiz',
        plan_id: null,
        week_num: null,
        score: 0.64,
        passed: false,
        pass_threshold: 0.7,
        weak_concepts: ['logarithms'],
        locale: 'en',
        per_topic: { logarithms: 0.5 },
        questions: [
          { id: 'q1', topic: 'logarithms', subject: 'math', stem: 'log 100?', options: [], correct: '' },
        ],
        answers: st.answers,
        feedback: null,
        item_feedback: {},
        item_scores: {},
        grading_status: 'complete',
        question_count: 1,
        created_at: '2026-11-16T10:00:00Z',
      },
    ];
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) =>
    createElement('a', { href }, children),
}));
const box = (tag: string) => {
  const Box = ({ children }: { children?: ReactNode }) => createElement(tag, null, children);
  Box.displayName = `Box(${tag})`;
  return Box;
};
vi.mock('@asf/ui/badge', () => ({ Badge: box('span') }));
vi.mock('@asf/ui/card', () => ({
  Card: box('div'),
  CardContent: box('div'),
  CardHeader: box('div'),
  CardTitle: box('h3'),
}));
vi.mock('@/components/markdown-math', () => ({
  MarkdownMath: ({ content, children }: { content?: string; children?: ReactNode }) =>
    createElement('span', null, content ?? children),
}));
vi.mock('@/hooks/use-language-preference', () => ({
  useLanguagePreference: () => ['en', () => undefined],
}));

describe('non-array test_attempts.answers (AS-189)', () => {
  let getTestAttempt: typeof import('./test-attempts').getTestAttempt;
  let TestAttemptView: typeof import('@/components/tests-archive').TestAttemptView;
  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://placeholder@db.asf-local.invalid/asf_local';
    ({ getTestAttempt } = await import('./test-attempts'));
    ({ TestAttemptView } = await import('@/components/tests-archive'));
  }, 60_000);

  for (const [label, value] of [
    ['object {}', {}],
    ['object with keys', { q1: 'A' }],
    ['string', 'x'],
    ['null', null],
  ] as const) {
    it(`${label}: getTestAttempt returns answers [] and the page renders`, async () => {
      st.answers = value;
      const attempt = await getTestAttempt('user_asf_local_test', '00000000-0000-4189-8000-000000000001');
      expect(attempt).not.toBeNull();
      expect(attempt!.answers).toEqual([]);
      const html = renderToStaticMarkup(createElement(TestAttemptView, { attempt: attempt! }));
      expect(html).toContain('log 100?');
    });
  }

  it('the page itself survives a non-array answers value', () => {
    const attempt = {
      id: 'x',
      kind: 'custom_quiz',
      plan_id: null,
      week_num: null,
      score: 0.5,
      passed: false,
      pass_threshold: 0.7,
      weak_concepts: [],
      question_count: 1,
      created_at: '2026-11-16T10:00:00Z',
      grading_status: 'complete',
      locale: 'en',
      per_topic: {},
      questions: [{ id: 'q1', topic: 't', subject: 'math', stem: 'Stem one', options: [], correct: '' }],
      answers: {} as unknown,
      item_feedback: {},
      item_scores: {},
      feedback: null,
    } as unknown as Parameters<typeof TestAttemptView>[0]['attempt'];
    const html = renderToStaticMarkup(createElement(TestAttemptView, { attempt }));
    expect(html).toContain('Stem one');
  });

  it('a real array still passes through unchanged', async () => {
    st.answers = [{ item_id: 'q1', chosen: '2' }];
    const attempt = await getTestAttempt('user_asf_local_test', '00000000-0000-4189-8000-000000000001');
    expect(attempt!.answers).toEqual([{ item_id: 'q1', chosen: '2' }]);
  });
});
