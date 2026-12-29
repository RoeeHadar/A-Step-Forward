import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { LESSON_COLUMNS, QUESTION_COLUMNS, atomLinks, lessonRow, questionRow } from './lesson-rows.mjs';
import { normalizeLesson } from './normalize-lesson.mjs';

const dir = 'scripts/seed_data/lessons/';
const lessons = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => normalizeLesson(JSON.parse(fs.readFileSync(dir + f, 'utf-8')), f));

test('every column is written, and nothing else', () => {
  assert.deepEqual(Object.keys(lessonRow(lessons[0])), LESSON_COLUMNS);
  assert.deepEqual(Object.keys(questionRow(lessons[0].questions[0])), QUESTION_COLUMNS);
});

test('each lesson links to an atom once, by its id', () => {
  for (const lesson of lessons) {
    const atoms = atomLinks(lesson).map((l) => l.skill_atom);
    assert.ok(atoms.every((a) => typeof a === 'string'), lesson.concept_id);
    assert.equal(new Set(atoms).size, atoms.length, lesson.concept_id);
  }
  const gauss = lessons.find((l) => l.concept_id === 'electric_field_gauss'); // its questions write atoms as objects
  assert.ok(atomLinks(gauss).some((l) => l.skill_atom === 'gauss_law' && l.role === 'teaches'));
});
