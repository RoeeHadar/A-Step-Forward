import { describe, expect, it } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import { gradeLessonAnswer } from './neon-db';
import type { LessonQuestionRow, LessonWithQuestions } from './neon-db';

/** Every matching question that the page shows when it takes the lesson from the lessons file. */
const shown = Object.entries(bundle as unknown as Record<string, LessonWithQuestions>).flatMap(([id, { questions }]) =>
  questions
    .filter((q) => q.kind === 'match' && q.answer_payload?.left_en?.length)
    .map((q) => ({ name: `${id} #${q.ord}`, q, size: q.answer_payload!.left_en!.length })),
);
const grade = (q: LessonQuestionRow, answer: unknown) => gradeLessonAnswer(q, answer, undefined).correct;
const question = (name: string) => shown.find((s) => s.name === name)!.q;

describe('grading matching questions', () => {
  it('has the authored lessons to check', () => {
    expect(shown.length).toBe(313);
  });

  // In every authored question the answers are written in the order of the items.
  it('accepts the right answer in every lesson', () => {
    const wrong = shown.filter(({ q, size }) => !grade(q, Array.from({ length: size }, (_, i) => i)));
    expect(wrong.map((s) => s.name)).toEqual([]);
  });

  it('rejects an empty, a partial and a rotated answer in every lesson', () => {
    const accepted = shown.filter(({ q, size }) => {
      const rotated = Array.from({ length: size }, (_, i) => (i + 1) % size);
      return grade(q, []) || grade(q, [0, ...Array(size - 1).fill(-1)]) || grade(q, rotated);
    });
    expect(accepted.map((s) => s.name)).toEqual([]);
  });

  it('accepts either of two answers with the same text, and only those', () => {
    const cosines = question('trigonometry_makhina #18'); // 0, π/2, π, 3π/2 → 1, 0, -1, 0
    expect(grade(cosines, [0, 3, 2, 1])).toBe(true);
    expect(grade(cosines, [0, 3, 2, 3])).toBe(true);
    expect(grade(cosines, [2, 1, 0, 3])).toBe(false);
  });

  it('uses the stored key, not the order of the items', () => {
    const q = { ...question('limits_intro #8') };
    for (const key of [{ correct_pairs: [2, 0, 1] }, { correct_pairs: [[1, 0], [0, 2], [2, 1]] }, { pairs: [[0, 2], [1, 0], [2, 1]] }]) {
      q.answer_payload = { left_en: ['a', 'b', 'c'], right_en: ['x', 'y', 'z'], ...key } as LessonQuestionRow['answer_payload'];
      expect(grade(q, [2, 0, 1])).toBe(true);
      expect(grade(q, [0, 1, 2])).toBe(false);
    }
  });

  it('never counts an answer as right when there is no answer key', () => {
    const q = { ...question('limits_intro #8') };
    q.answer_payload = { left_en: ['a', 'b'], right_en: ['c', 'd'] };
    expect(grade(q, [])).toBe(false);
    expect(grade(q, [0, 1])).toBe(false);
  });
});
