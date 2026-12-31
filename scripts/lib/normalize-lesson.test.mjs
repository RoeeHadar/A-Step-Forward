import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  acceptableAnswersLookBroken,
  agentHintsIsStructured,
  buildAnswerPayload,
  normalizeLesson,
  validateLesson,
  validateLessonStrict,
} from './normalize-lesson.mjs';

test('acceptableAnswersLookBroken flags empty / artifact / bare-token lists', () => {
  assert.equal(acceptableAnswersLookBroken([]), true);
  assert.equal(acceptableAnswersLookBroken(null), true);
  assert.equal(acceptableAnswersLookBroken(['']), true);
  assert.equal(acceptableAnswersLookBroken(['6']), true, 'bare 1-char token is unusable');
  assert.equal(
    acceptableAnswersLookBroken(['Re-substitute or verify units']),
    true,
    'known filler artifact',
  );
  assert.equal(acceptableAnswersLookBroken(["f'(x) = 28x^3 - 6x"]), false);
});

test('agentHintsIsStructured accepts objects, rejects strings/arrays', () => {
  assert.equal(agentHintsIsStructured('some string'), false);
  assert.equal(agentHintsIsStructured(['a']), false);
  assert.equal(agentHintsIsStructured(null), false);
  assert.equal(agentHintsIsStructured({ skill_atoms_unlocked: ['a'] }), true);
  assert.equal(agentHintsIsStructured({ key_insights: [] }), true);
});

test('validateLessonStrict catches unstructured hints, empty atoms, low variety', () => {
  const lesson = {
    concept_id: 'demo',
    subject: 'math',
    level: 'high_school',
    title_en: 'Demo',
    title_he: 'הדגמה',
    summary_en: 'x',
    summary_he: 'x',
    sections: [],
    agent_hints: 'a plain string',
    questions: [
      { kind: 'short_answer', skill_atoms: [], answer_payload: { acceptable_answers: ['6'] } },
    ],
  };
  const errors = validateLessonStrict('demo.json', lesson);
  assert.ok(errors.some((e) => e.includes('agent_hints must be a structured object')));
  assert.ok(errors.some((e) => e.includes('must exercise >=1 skill_atom')));
  assert.ok(errors.some((e) => e.includes('acceptable_answers look broken')));
  assert.ok(errors.some((e) => e.includes('question-kind diversity too low')));
});

test('normalizeLesson turns number and boolean answers into text, as the database does', () => {
  const answers = [15, 0, 7.071068, true, false, '12', null, undefined];
  const { questions } = normalizeLesson(
    { concept_id: 'demo', questions: answers.map((correct_answer) => ({ kind: 'numeric', correct_answer })) },
    'demo.json',
  );
  assert.deepEqual(
    questions.map((q) => q.correct_answer),
    ['15', '0', '7.071068', 'true', 'false', '12', null, undefined],
  );
});

test('seeding keeps the content and answer key of every match and ordering question', () => {
  const dir = new URL('../seed_data/lessons/', import.meta.url);
  const lost = [];
  const checked = { match: 0, ordering: 0 };
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const { questions } = normalizeLesson(JSON.parse(fs.readFileSync(new URL(file, dir), 'utf8')), file);
    for (const q of questions) {
      const authored = { ...q.answer_payload, ...q };
      const stored = buildAnswerPayload(q);
      if (q.kind === 'match' && authored.left_en) {
        checked.match += 1;
        const { left_en, right_en, left_he, right_he } = authored;
        const key = authored.correct_pairs ?? authored.pairs;
        try {
          assert.deepEqual(stored, { left_en, left_he, right_en, right_he, correct_pairs: key });
          assert.ok(key.length === left_en.length);
        } catch {
          lost.push(`${file} #${q.ord}`);
        }
      } else if (q.kind === 'ordering' && authored.steps_en) {
        checked.ordering += 1;
        // The key must name every step once; without one, every order is graded as wrong.
        const everyStep = JSON.stringify(authored.steps_en.map((_, i) => i));
        const key = stored.correct_order;
        const complete = Array.isArray(key) && JSON.stringify([...key].sort((a, b) => a - b)) === everyStep;
        if (!stored.steps_en || !complete || JSON.stringify(key) !== JSON.stringify(authored.correct_order)) {
          lost.push(`${file} #${q.ord}`);
        }
      }
    }
  }
  // Step-by-step lessons do not use these kinds, so the count goes down as lessons are rewritten.
  assert.ok(checked.match > 200 && checked.ordering > 200, JSON.stringify(checked));
  assert.deepEqual(lost, []);
});

test('match and ordering content keeps its meaning under every name that lessons use', () => {
  const payload = (kind, answer_payload) =>
    normalizeLesson({ concept_id: 'demo', questions: [{ kind, answer_payload }] }, 'demo.json').questions[0].answer_payload;
  const match = { left_en: ['a', 'b'], left_he: ['א', 'ב'], right_en: ['x', 'y'], right_he: ['ח', 'ט'], correct_pairs: [[0, 0], [1, 1]] };
  assert.deepEqual(payload('match', { pairs: [
    { left_en: 'a', left_he: 'א', right_en: 'x', right_he: 'ח' }, { left_en: 'b', left_he: 'ב', right_en: 'y', right_he: 'ט' },
  ] }), match);
  assert.deepEqual(payload('match', {
    pairs_en: [{ left: 'a', right: 'x' }, { left: 'b', right: 'y' }], pairs_he: [{ left: 'א', right: 'ח' }, { left: 'ב', right: 'ט' }],
  }), match);
  const steps = { steps_en: ['a', 'b'], steps_he: ['א', 'ב'] };
  assert.deepEqual(payload('ordering', { items_en: steps.steps_en, items_he: steps.steps_he, correct_order: [1, 0] }), { ...steps, correct_order: [1, 0] });
  assert.deepEqual(payload('ordering', { order_en: steps.steps_en, order_he: steps.steps_he }), { ...steps, correct_order: [0, 1] });
  // Index pairs are an answer key, not content.
  assert.deepEqual(payload('match', { left_en: ['a'], pairs: [[0, 0]] }), { left_en: ['a'], pairs: [[0, 0]] });
});

test('a match or ordering question that cannot be shown or graded is refused', () => {
  const errors = (kind, answer_payload) =>
    validateLesson('demo.json', normalizeLesson({ concept_id: 'demo', sections: [{ kind: 'intuition' }], questions: [{ kind, stem_en: 'x', answer_payload }] }, 'demo.json'))
      .filter((e) => e.startsWith('q[0]'));
  const steps = { steps_en: ['a', 'b'], steps_he: ['א', 'ב'] };
  assert.deepEqual(errors('ordering', { ...steps, correct_order: [0, 1] }), []);
  assert.match(errors('ordering', steps)[0], /answer key/);
  assert.match(errors('ordering', { ...steps, steps_he: ['א'], correct_order: [0, 1] })[0], /different number/);
  assert.match(errors('match', { items: ['a'] })[0], /both languages/);
});

test('an older top-level copy of the options does not hide the edited ones', () => {
  const lesson = normalizeLesson({
    questions: [{
      kind: 'mcq',
      options_en: ['$\\text{old}$', 'b'],
      options_he: ['$\\text{old}$', 'b'],
      answer_payload: { options_en: ['new', 'b'], options_he: ['חדש', 'ב'], correct_index: 0 },
    }],
  }, 'demo.json');
  assert.deepEqual(lesson.questions[0].options_en, ['new', 'b']);
  assert.deepEqual(lesson.questions[0].options_he, ['חדש', 'ב']);
});
