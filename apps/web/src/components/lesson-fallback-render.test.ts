import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import bundle from '@/lib/lessons-bundle.generated.json';
import type { LessonWithQuestions } from '@/lib/neon-db';
import { LessonQuizPanel } from './lesson-quiz-panel';

// Drawing formulas takes over 95% of the time here and is not what is tested.
vi.mock('./markdown-math', () => ({ MarkdownMath: ({ children }: { children: string }) => children }));

// When the database has no row for a lesson, or cannot be read, the page gets
// the lesson from this file, so it must have the shape the database gives.
const lessons = Object.entries(bundle as unknown as Record<string, LessonWithQuestions>);

describe('lessons served from the lessons file', () => {
  it('hold every correct_answer as text, like the database column', () => {
    const wrong = lessons.flatMap(([id, { questions }]) =>
      questions
        .filter((q) => q.correct_answer !== null && typeof q.correct_answer !== 'string')
        .map((q) => `${id} #${q.ord}: ${typeof q.correct_answer}`),
    );
    expect(wrong).toEqual([]);
  });

  it('render their questions, for every lesson in both languages', () => {
    const failed: string[] = [];
    for (const [id, data] of lessons) {
      for (const lang of ['he', 'en'] as const) {
        try {
          // 'uni' is the highest level, so no question is hidden from this render.
          const html = renderToString(
            createElement(LessonQuizPanel, { data, lang, conceptId: id, learnerLevel: 'uni' }),
          );
          if (html.length < 500) failed.push(`${id} (${lang}): almost empty`);
        } catch (err) {
          failed.push(`${id} (${lang}): ${(err as Error).message}`);
        }
      }
    }
    expect(failed).toEqual([]);
  }, 60_000);
});
