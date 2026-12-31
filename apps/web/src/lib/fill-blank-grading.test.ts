import { describe, expect, it } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import { gradeLessonAnswer } from './neon-db';
import type { LessonWithQuestions } from './neon-db';

const lessons = bundle as unknown as Record<string, LessonWithQuestions>;
const fillBlanks = Object.entries(lessons).flatMap(([id, { questions }]) =>
  questions.filter((q) => q.kind === 'fill_blank').map((q) => ({ name: `${id} #${q.ord}`, q })),
);
const grade = (q: (typeof fillBlanks)[number]['q'], answer: string) => gradeLessonAnswer(q, answer, undefined).correct;

describe('grading fill-in questions', () => {
  it('accepts every answer that the lesson lists, in every lesson', () => {
    // Step-by-step lessons do not use these kinds, so the count goes down as lessons are rewritten.
    expect(fillBlanks.length).toBeGreaterThan(230);
    const rejected = fillBlanks.flatMap(({ name, q }) =>
      [q.correct_answer!, ...(q.answer_payload?.acceptable_answers ?? [])]
        .filter((a) => !grade(q, a))
        .map((a) => `${name}: ${a}`),
    );
    expect(rejected).toEqual([]);
  });

  it('rejects an empty and an unrelated answer in every lesson', () => {
    expect(fillBlanks.filter(({ q }) => grade(q, '') || grade(q, 'zzz')).map((s) => s.name)).toEqual([]);
  });

  it('accepts the Hebrew wording for angles with a sum of 180°, not the one for 90°', () => {
    // geometry_basics asked this until it became a step-by-step lesson without fill-in questions.
    const q: (typeof fillBlanks)[number]['q'] = {
      ...fillBlanks[0]!.q,
      stem_en: 'Fill: consecutive interior angles between parallels are $\\underline{\\hspace{1cm}}$ (relationship word).',
      stem_he: 'השלימו: זוויות חד-צדדיות סמוכות בין מקבילים הן $\\underline{\\hspace{1cm}}$.',
      correct_answer: 'supplementary',
      answer_payload: {
        acceptable_answers: ['supplementary', 'sum to 180', 'משלימות ל-180', 'משלימות ל-180°', 'משלימות ל 180', 'משלימות ל־180', 'משלימות ל־180°', 'משלימות ל-180 מעלות', 'משלימות'],
        case_sensitive: false,
      },
    };
    for (const a of ['משלימות ל-180°', 'משלימות ל־180°', 'משלימות ל-$180°$', 'משלימות', 'supplementary']) expect(grade(q, a)).toBe(true);
    for (const a of ['משלימות ל-90°', '180°', 'שוות']) expect(grade(q, a)).toBe(false);
  });

  it('knows that the focus of y²=2px is (p/2, 0), not (p, 0)', () => {
    const { q } = fillBlanks.find((f) => f.name === 'analytic_geometry_5pt #19')!;
    expect(grade(q, 'p/2')).toBe(true);
    expect(grade(q, 'p')).toBe(false);
  });

  it('knows that y²=2px has 2p, not 4p, before the x', () => {
    for (const lesson of ['analytic_geometry_ellipse', 'analytic_geometry_conics']) {
      const { q } = fillBlanks.find((f) => f.name === `${lesson} #19`)!;
      expect(grade(q, '2p')).toBe(true);
      expect(grade(q, '4p')).toBe(false);
    }
  });
});
