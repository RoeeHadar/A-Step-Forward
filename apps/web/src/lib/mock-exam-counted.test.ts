import { describe, expect, it } from 'vitest';
import corpus from './exam-style-corpus.generated.json';
import { getMockExamById, mockExamIndex } from './mock-exam-catalog';
import { countedQuestions } from './mock-exam-counted';
import { aggregateProcessScores } from './process-grader';

const exam = (id: string) => getMockExamById(id)!;
const counted = (id: string, answered: string[]) =>
  countedQuestions(exam(id), Object.fromEntries(answered.map((q) => [q, 'an answer']))).map(
    (c) => c.question.id,
  );

describe('which full-exam questions are scored', () => {
  it('scores "answer 3 of 6" on 3, so skipped questions cost nothing', () => {
    const ids = counted('hs_physics_mechanics_mock_1', ['q2', 'q4', 'q6']);
    expect(ids).toEqual(['q2', 'q4', 'q6']);
    expect(aggregateProcessScores(ids, { q2: 1, q4: 1, q6: 1 })).toBe(1);
  });

  it('still counts a question that was asked for and left blank', () => {
    const ids = counted('hs_physics_mechanics_mock_1', ['q4']);
    expect(ids).toHaveLength(3);
    expect(ids).toContain('q4');
  });

  it('lets the 3-unit student skip one question anywhere in the exam', () => {
    const all = ['sAq1', 'sAq2', 'sBq1', 'sBq2', 'sCq1', 'sCq2'];
    const five = all.filter((q) => q !== 'sAq2');
    expect(counted('math_3pt_mock_1', five)).toEqual(five);
    expect(counted('math_3pt_mock_1', all)).toEqual(all.slice(0, 5));
  });

  it('weighs questions by their points', () => {
    expect(aggregateProcessScores(['q1', 'q5'], { q5: 1 }, { q1: 7, q5: 24 })).toBeCloseTo(
      24 / 31,
      3,
    );
  });
});

const everyQuestion = mockExamIndex.flatMap((e) =>
  exam(e.id).sections.flatMap((s) => s.questions.map((q) => ({ exam: e.id, q }))),
);

describe('the full exams themselves', () => {
  it('asks for as many points as each section says', () => {
    for (const { id } of mockExamIndex) {
      for (const s of exam(id).sections) {
        const asked = s.questions.slice(0, s.choose).reduce((n, q) => n + q.points, 0);
        expect(Math.abs(asked - s.points), `${id} ${s.id}`).toBeLessThan(0.1);
      }
    }
  });

  it('gives every question a full solution in both languages, with no words in mixed letters', () => {
    const mixed = /[א-ת][A-Za-z]|[A-Za-z][א-ת]/;
    for (const { exam: id, q } of everyQuestion) {
      for (const text of [q.sample_solution_he, q.sample_solution_en, q.rubric_he, q.body_he]) {
        expect(text, `${id} ${q.id}`).toBeTruthy();
      }
      const hebrew = [q.body_he, q.sample_solution_he, q.rubric_he, ...q.expected_steps_he]
        .join(' ')
        .replace(/\$[^$]*\$/g, ' ');
      expect(hebrew.match(mixed), `${id} ${q.id}`).toBeNull();
      // Every part that is asked is also solved, in both languages.
      const parts = (t: string, letters: string) =>
        [...letters].filter((l) => new RegExp(`(^|\\n)\\(${l}\\) `).test(t)).length;
      if (q.type === 'open' && parts(q.body_en, 'abcd') > 0) {
        const n = parts(q.body_en, 'abcd');
        expect(
          [
            parts(q.body_he, 'אבגד'),
            parts(q.sample_solution_en, 'abcd'),
            parts(q.sample_solution_he, 'אבגד'),
          ],
          `${id} ${q.id}`,
        ).toEqual([n, n, n]);
      }
    }
  });

  it('keeps the question bank copy the same as the exam', () => {
    const bank = new Map(corpus.items.map((i) => [i.id, i]));
    for (const { exam: id, q } of everyQuestion) {
      const copy = bank.get(`mockextract_${id}_${q.id}`);
      if (copy) expect(copy.sample_solution_he, `${id} ${q.id}`).toBe(q.sample_solution_he);
    }
  });
});
