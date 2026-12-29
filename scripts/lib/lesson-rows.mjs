/**
 * The rows that one normalized lesson becomes in the database. Shared by
 * seed-lessons.mjs (writes them) and lesson-refresh.mjs (compares them).
 */
import { buildAnswerPayload } from './normalize-lesson.mjs';

export const LESSON_COLUMNS = [
  'concept_id', 'subject', 'level', 'math_track',
  'title_en', 'title_he', 'summary_en', 'summary_he',
  'sections', 'agent_hints', 'est_minutes', 'author', 'version',
  'level_focus', 'skill_atom_bank',
];

export const QUESTION_COLUMNS = [
  'ord', 'kind', 'difficulty',
  'stem_en', 'stem_he', 'options_en', 'options_he',
  'correct_index', 'correct_answer', 'answer_payload',
  'rubric_en', 'rubric_he',
  'explanation_en', 'explanation_he', 'skill_atoms',
  'points_level_min',
];

export function lessonRow(data) {
  return {
    concept_id: data.concept_id,
    subject: data.subject,
    level: data.level,
    math_track: data.math_track ?? [],
    title_en: data.title_en,
    title_he: data.title_he,
    summary_en: data.summary_en,
    summary_he: data.summary_he,
    sections: data.sections,
    agent_hints: data.agent_hints ?? {},
    est_minutes: data.est_minutes ?? 15,
    author: data.author ?? 'cursor-claude-2026',
    version: data.version ?? 1,
    level_focus: data.level_focus || null,
    skill_atom_bank: data.skill_atom_bank || null,
  };
}

export function questionRow(q) {
  return {
    ord: q.ord,
    kind: q.kind,
    difficulty: q.difficulty,
    stem_en: q.stem_en,
    stem_he: q.stem_he,
    options_en: q.options_en || null,
    options_he: q.options_he || null,
    correct_index: q.correct_index ?? null,
    correct_answer: q.correct_answer ?? null,
    answer_payload: buildAnswerPayload(q) || null,
    rubric_en: q.rubric_en ?? null,
    rubric_he: q.rubric_he ?? null,
    explanation_en: q.explanation_en,
    explanation_he: q.explanation_he,
    skill_atoms: q.skill_atoms ?? [],
    points_level_min: q.points_level_min ?? null,
  };
}

/** Every skill atom of the lesson, as { skill_atom, role }: taught ones, then the rest. */
export function atomLinks(data) {
  const taught = new Set(data.agent_hints?.skill_atoms_unlocked ?? []);
  // Three lessons write some atoms as { id, label_en, label_he }.
  const exercised = new Set(data.questions.flatMap((q) => q.skill_atoms ?? []).map((a) => a?.id ?? a));
  return [
    ...[...taught].map((skill_atom) => ({ skill_atom, role: 'teaches' })),
    ...[...exercised].filter((a) => !taught.has(a)).map((skill_atom) => ({ skill_atom, role: 'exercises' })),
  ];
}

/** Query with a text built here: version 1 of the driver dropped sql(text, params) for sql.query. */
export const query = (sql, text, params = []) => (sql.query ? sql.query(text, params) : sql(text, params));
