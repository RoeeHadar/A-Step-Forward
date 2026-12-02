import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  acceptableAnswersLookBroken,
  agentHintsIsStructured,
  validateLesson,
  validateLessonStrict,
} from './normalize-lesson.mjs';

const LESSONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../seed_data/lessons');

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

test('validateLesson rejects non-string skill_atoms', () => {
  const lesson = {
    concept_id: 'demo',
    subject: 'math',
    level: 'high_school',
    title_en: 'Demo',
    title_he: 'Demo',
    summary_en: 'x',
    summary_he: 'x',
    sections: [
      {
        kind: 'intro',
        title_en: 'Intro',
        title_he: 'Intro',
        body_en_md: 'body',
        body_he_md: 'body',
      },
    ],
    questions: [
      {
        kind: 'short_answer',
        difficulty: 'medium',
        stem_en: 'Stem',
        stem_he: 'Stem',
        skill_atoms: [
          { id: 'angular_velocity', label_en: 'angular_velocity', label_he: 'angular_velocity' },
        ],
      },
    ],
  };
  const errors = validateLesson('demo.json', lesson);
  assert.ok(
    errors.some((e) => e.includes('skill_atoms must be string ids')),
    `expected reject of dict atom, got: ${errors.join('; ')}`,
  );
});

test('seed lesson JSON has no object-shaped question skill_atoms', () => {
  const dir = process.env.AS243_LESSONS_DIR || LESSONS_DIR;
  const files = readdirSync(dir).filter((name) => name.endsWith('.json'));
  const hits = [];
  for (const name of files) {
    const data = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    for (const q of data.questions || []) {
      for (const atom of q.skill_atoms || []) {
        if (atom !== null && typeof atom === 'object') {
          hits.push(`${name}:ord=${q.ord}:id=${atom.id ?? '?'}`);
        }
      }
    }
  }
  assert.equal(hits.length, 0, `object-shaped skill_atoms reintroduced: ${hits.join('; ')}`);
});
