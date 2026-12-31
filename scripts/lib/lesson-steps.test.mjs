import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { isStepLesson, stepLessonProblems } from './lesson-steps.mjs';

const DIR = 'scripts/seed_data/lessons/';
const read = (file) => JSON.parse(fs.readFileSync(DIR + file, 'utf8'));
const good = () => read('definite_integrals__5pt.json');

test('every step lesson follows the rules', () => {
  const found = fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => [f, read(f)])
    .filter(([, raw]) => isStepLesson(raw))
    .flatMap(([f, raw]) => stepLessonProblems(raw).map((p) => `${f}: ${p}`));
  assert.deepEqual(found, []);
});

/** Breaks the good lesson in one way and expects exactly that complaint. */
function complains(name, breakIt, expected) {
  test(`complains about ${name}`, () => {
    const lesson = good();
    breakIt(lesson);
    const problems = stepLessonProblems(lesson);
    assert.ok(problems.some((p) => expected.test(p)), problems.join('\n') || 'no complaint');
  });
}

complains('a long screen', (l) => (l.sections[0].body_he_md += ' מילה'.repeat(170)), /screen 1: text \(he\)/);
complains('a missing language', (l) => delete l.sections[0].step.key_en, /key_he needs text in both/);
complains('a missing language deep inside', (l) => (l.sections[1].step.tries[0].slips[0].say_he = ''), /say_he needs text/);
complains('a late first question', (l) => [0, 1].forEach((i) => delete l.sections[i].step.tries), /first two screens/);
complains('a proof on the main path', (l) => (l.sections[2].body_he_md += ' נוכיח את זה.'), /screen 3: talks about proving/);
complains('a formula inside a picture', (l) => (l.sections[0].step.figures[1].text_he = '$x$'), /inside a picture/);
complains('an unknown picture', (l) => (l.sections[0].step.figures[0].type = 'pie'), /unknown picture/);
complains('a picture that says nothing in words', (l) => delete l.sections[0].step.figures[0].caption_he, /needs a caption/);
complains('an option key outside the list', (l) => (l.sections[5].step.tries[0].correct = 7), /right answer among them/);
complains('no worked examples', (l) => l.sections.forEach((s) => (s.kind = 'summary')), /2 worked examples/);
complains('no questions with a full solution', (l) => (l.questions = l.questions.filter((q) => q.kind !== 'open')), /2 questions with a full solution/);
complains('an old section in a step lesson', (l) => delete l.sections[4].step, /screen 5: has no step/);

test('a proof in the optional part is fine', () => {
  const lesson = good();
  lesson.sections[2].step.more.body_he += ' וזו גם הוכחה.';
  assert.deepEqual(stepLessonProblems(lesson), []);
});
