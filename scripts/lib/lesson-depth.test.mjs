import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonMetrics } from './lesson-depth.mjs';
import { solutionSteps } from './verify-question.mjs';

const lesson = (explain) => ({
  sections: [],
  questions: [1, 2, 3, 4].map((n) => ({
    stem_en: `Q${n}`,
    explanation_en: explain(n),
    explanation_he: '',
  })),
});

test('advice glued to a real sentence is found under four questions', () => {
  const pasted = lesson((n) => `The value is ${n}. Always write the check step to keep your marks.`);
  assert.equal(lessonMetrics(pasted).pastedParagraphs, 1);
});

test('explanations of their own, and a shared answer line, are not pasted advice', () => {
  const own = lesson((n) => `Add ${n} to both sides, then divide by ${n}.\n\n**Answer:** statements 1, 3, and 4.`);
  assert.equal(lessonMetrics(own).pastedParagraphs, 0);
});

test('solution steps ignore headings and the answer line', () => {
  assert.equal(solutionSteps('**Step 1 — Setup.**\n\n**Step 2 — Solve.**\n\n**Answer:** 5'), 0);
  assert.equal(solutionSteps('**Step 1.** 2x = 6.\n\n**Step 2.** x = 3.\n\n**Answer:** 3'), 2);
});
