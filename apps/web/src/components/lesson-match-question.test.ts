import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import bundle from '@/lib/lessons-bundle.generated.json';
import type { LessonWithQuestions } from '@/lib/neon-db';
import { LessonQuizPanel } from './lesson-quiz-panel';

const lessons = Object.entries(bundle as unknown as Record<string, LessonWithQuestions>);
/** Each lesson with its matching questions only. */
const matching = lessons
  .map(([id, data]) => ({ id, data: { ...data, questions: data.questions.filter((q) => q.kind === 'match') } }))
  .filter(({ data }) => data.questions.length > 0);

const render = (id: string, data: LessonWithQuestions, lang: 'he' | 'en') =>
  renderToString(createElement(LessonQuizPanel, { data, lang, conceptId: id, learnerLevel: 'uni' }));
const optionTexts = (html: string) => [...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]);
const only = (id: string) => matching.find((m) => m.id === id)!.data;

describe('matching and ordering questions', () => {
  it('are never shown as unavailable, in any lesson', () => {
    const asked = lessons
      .map(([id, data]) => ({ id, data: { ...data, questions: data.questions.filter((q) => q.kind === 'match' || q.kind === 'ordering') } }))
      .filter(({ data }) => data.questions.length > 0);
    const missing = asked.filter(({ id, data }) =>
      render(id, data, 'he').includes('אינה זמינה') || render(id, data, 'en').includes('question is unavailable'),
    );
    // Step-by-step lessons do not use these kinds, so the count goes down as lessons are rewritten.
    expect(asked.reduce((n, { data }) => n + data.questions.length, 0)).toBeGreaterThan(400);
    expect(missing.map((m) => m.id)).toEqual([]);
  }, 60_000);
});

describe('matching questions', () => {
  it('never show formula code in a dropdown, in any lesson', () => {
    const raw: string[] = [];
    let options = 0;
    for (const { id, data } of matching) {
      for (const lang of ['he', 'en'] as const) {
        const texts = optionTexts(render(id, data, lang));
        options += texts.length;
        if (texts.some((t) => /[$\\]/.test(t ?? ''))) raw.push(`${id} (${lang})`);
      }
    }
    expect(options).toBeGreaterThan(1000);
    expect(raw).toEqual([]);
  }, 60_000);

  it('list answers with formulas beside letters, drawn as formulas', () => {
    const html = render('absolute_extrema', only('absolute_extrema'), 'en');
    expect(optionTexts(html).slice(0, 4)).toEqual(['Choose…', 'A', 'B', 'C']);
    const list = /<ul aria-label="Possible answers"[\s\S]*?<\/ul>/.exec(html)?.[0] ?? '';
    expect(list).toContain('class="katex"');
    expect(optionTexts(render('derivatives_trigonometric', only('derivatives_trigonometric'), 'he')).slice(1, 4)).toEqual(['א', 'ב', 'ג']);
  });

  it('keep plain answers in the dropdown itself', () => {
    const html = render('percentages_applications', only('percentages_applications'), 'en');
    expect(optionTexts(html)).toContain('*1.10');
    expect(html).not.toContain('Possible answers');
  });
});
