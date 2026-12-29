import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  acceptableAnswersLookBroken,
  agentHintsIsStructured,
  buildAnswerPayload,
  normalizeLesson,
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
  assert.ok(checked.match >= 268 && checked.ordering >= 273, JSON.stringify(checked));
  assert.deepEqual(lost, []);
});
