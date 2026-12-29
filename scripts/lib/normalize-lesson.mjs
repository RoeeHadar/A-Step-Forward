/**
 * Shared normalization + validation for authored lesson JSON.
 * Used by seed-lessons.mjs and generate-lessons-artifacts.mjs.
 */

import { normalizeLessonLatex } from './normalize-latex.mjs';

export const SECTION_KINDS = new Set([
  'intro',
  'definition',
  'theory',
  'worked_example',
  'checkpoint',
  'method_guide',
  'exercise_set',
  'pitfall',
  'before_exam',
  'exam_problems',
  'practice_tip',
  'summary',
  'why_matters',
]);

export const Q_KINDS = new Set([
  'mcq',
  'mcq_multi',
  'true_false',
  'open',
  'short_answer',
  'fill_blank',
  'numeric',
  'match',
  'ordering',
  'derivation',
]);

export const DIFFICULTIES = new Set(['easy', 'medium', 'hard']);

const DIFFICULTY_MAP = { 1: 'easy', 2: 'medium', 3: 'hard', easy: 'easy', medium: 'medium', hard: 'hard' };

function inferLevel(raw) {
  if (raw.level) return raw.level;
  if (raw.level_min) return raw.level_min;
  const d = String(raw.difficulty ?? '').toLowerCase();
  if (d === 'beginner' || d === 'easy') return 'high_school';
  if (d === 'intermediate') return 'high_school';
  if (d === 'advanced' || d === 'hard') return 'university';
  return 'high_school';
}

function normalizeSection(section) {
  const s = { ...section };
  if (!s.body_en_md?.trim() && s.body_en?.trim()) s.body_en_md = s.body_en;
  if (!s.body_he_md?.trim() && s.body_he?.trim()) s.body_he_md = s.body_he;
  s.title_en = s.title_en ?? '';
  s.title_he = s.title_he ?? s.title_en ?? '';
  s.body_en_md = s.body_en_md ?? '';
  s.body_he_md = s.body_he_md ?? '';
  return s;
}

function normalizeQuestion(q, index) {
  const out = { ...q };
  out.ord = typeof out.ord === 'number' ? out.ord : index + 1;
  const diff = DIFFICULTY_MAP[out.difficulty] ?? 'medium';
  out.difficulty = diff;

  // Migrate answers stored only inside answer_payload onto the canonical
  // top-level fields the seed pipeline + grader read. Without this, every kind
  // except mcq seeds with a null answer key and grades correct answers as wrong.
  if (out.answer_payload && typeof out.answer_payload === 'object') {
    const p = out.answer_payload;
    if (out.kind === 'mcq' && p.options_en && p.correct_index !== undefined) {
      out.options_en = out.options_en ?? p.options_en;
      out.options_he = out.options_he ?? p.options_he ?? p.options_en;
      out.correct_index = out.correct_index ?? p.correct_index;
    }
    if (out.kind === 'mcq_multi' && Array.isArray(p.correct_indices) && out.correct_indices === undefined) {
      out.correct_indices = p.correct_indices;
      out.options_en = out.options_en ?? p.options_en;
      out.options_he = out.options_he ?? p.options_he ?? p.options_en;
    }
    if (out.kind === 'true_false' && out.correct_bool === undefined) {
      if (typeof p.value === 'boolean') out.correct_bool = p.value;
      else if (typeof p.correct_bool === 'boolean') out.correct_bool = p.correct_bool;
      else if (typeof p.correct === 'boolean') out.correct_bool = p.correct;
    }
    if (out.kind === 'true_false' && typeof out.correct_bool === 'boolean') {
      out.answer_payload = { ...(typeof p === 'object' && p ? p : {}), correct_bool: out.correct_bool };
    }
    if ((out.kind === 'numeric' || out.kind === 'fill_blank') && (out.correct_answer === undefined || out.correct_answer === null)) {
      const v = p.value ?? p.answer ?? (Array.isArray(p.acceptable_answers) ? p.acceptable_answers[0] : undefined);
      if (v !== undefined && v !== null) out.correct_answer = String(v);
    }
    if (out.kind === 'short_answer' && out.acceptable_answers === undefined && Array.isArray(p.acceptable_answers)) {
      out.acceptable_answers = p.acceptable_answers;
      out.case_sensitive = out.case_sensitive ?? Boolean(p.case_sensitive);
    }
  }

  // lesson_questions.correct_answer is TEXT, so pages expect a string. Without
  // this, a lesson served from the generated bundle crashes on 15 or true.
  if (out.correct_answer != null) out.correct_answer = String(out.correct_answer);

  out.stem_en = out.stem_en ?? '';
  out.stem_he = out.stem_he ?? out.stem_en ?? '';
  out.explanation_en = out.explanation_en ?? '';
  out.explanation_he = out.explanation_he ?? out.explanation_en ?? '';
  out.skill_atoms = Array.isArray(out.skill_atoms) ? out.skill_atoms : [];
  return out;
}

/** Normalize raw lesson JSON into a DB-ready shape. */
export function normalizeLesson(raw, fileBase) {
  const conceptId = raw.concept_id ?? raw.id ?? fileBase.replace(/\.json$/, '');
  const titleEn = raw.title_en ?? conceptId.replace(/_/g, ' ');
  const titleHe = raw.title_he ?? titleEn;

  const sections = (raw.sections ?? []).map(normalizeSection);
  const questions = (raw.questions ?? []).map(normalizeQuestion);

  const lesson = {
    concept_id: conceptId,
    subject: raw.subject ?? 'math',
    level: inferLevel(raw),
    math_track: Array.isArray(raw.math_track) ? raw.math_track : [],
    title_en: titleEn,
    title_he: titleHe,
    summary_en: raw.summary_en ?? titleEn,
    summary_he: raw.summary_he ?? titleHe,
    sections,
    agent_hints: raw.agent_hints ?? {},
    questions,
    est_minutes: raw.est_minutes ?? raw.estimated_minutes ?? raw.duration_min ?? 20,
    author: raw.author ?? 'cursor-claude-2026',
    version: raw.version ?? 1,
    level_focus: raw.level_focus ?? null,
    skill_atom_bank: raw.skill_atom_bank ?? null,
  };
  return normalizeLessonLatex(lesson);
}

/** The answer_payload that seed-lessons.mjs stores for a normalized question. */
export function buildAnswerPayload(q) {
  // Most lessons hold match and ordering content inside answer_payload.
  const p = q.answer_payload ?? {};
  switch (q.kind) {
    case 'mcq_multi':
      return { correct_indices: [...q.correct_indices].sort((a, b) => a - b) };
    case 'true_false':
      return { correct_bool: q.correct_bool };
    case 'short_answer':
      return { acceptable_answers: q.acceptable_answers, case_sensitive: Boolean(q.case_sensitive) };
    case 'match':
      return {
        left_en: q.left_en ?? p.left_en, left_he: q.left_he ?? p.left_he,
        right_en: q.right_en ?? p.right_en, right_he: q.right_he ?? p.right_he,
        // Some lessons name the key `pairs`.
        correct_pairs: q.correct_pairs ?? p.correct_pairs ?? p.pairs,
      };
    case 'ordering':
      return {
        steps_en: q.steps_en ?? p.steps_en, steps_he: q.steps_he ?? p.steps_he,
        correct_order: q.correct_order ?? p.correct_order,
      };
    case 'derivation':
      return q.expected_steps ? { expected_steps: q.expected_steps } : null;
    default:
      return q.answer_payload ?? null;
  }
}

export function validateLesson(file, l) {
  const errors = [];
  if (!l.concept_id) errors.push('missing concept_id');
  if (!l.title_en?.trim()) errors.push('missing title_en');
  if (!l.title_he?.trim()) errors.push('missing title_he');
  if (!Array.isArray(l.sections) || l.sections.length === 0) {
    errors.push('sections must be non-empty array');
    return errors;
  }

  for (const [i, s] of l.sections.entries()) {
    if (!SECTION_KINDS.has(s.kind)) {
      errors.push(`section[${i}].kind invalid: ${s.kind}`);
      continue;
    }
    if (!s.title_en?.trim() || !s.title_he?.trim()) {
      errors.push(`section[${i}] title_en/title_he required`);
    }
    if (s.kind === 'checkpoint') {
      if (!s.body_en_md?.trim() || !s.body_he_md?.trim()) {
        errors.push(`section[${i}] checkpoint body_en_md/body_he_md required`);
      }
      if (!s.checkpoint_solution_en?.trim() || !s.checkpoint_solution_he?.trim()) {
        errors.push(`section[${i}] checkpoint solutions required`);
      }
      continue;
    }
    if (s.kind === 'exercise_set') {
      if (!Array.isArray(s.exercises) || s.exercises.length < 4) {
        errors.push(`section[${i}] exercise_set needs >=4 exercises`);
      } else {
        for (const [j, ex] of s.exercises.entries()) {
          if (!ex.body_en?.trim() || !ex.body_he?.trim()) {
            errors.push(`section[${i}].exercises[${j}] body_en/body_he required`);
          }
        }
      }
      continue;
    }
    if (!s.body_en_md?.trim() || !s.body_he_md?.trim()) {
      errors.push(`section[${i}] body_en_md/body_he_md required`);
    }
  }

  if (!Array.isArray(l.questions)) {
    errors.push('questions must be an array');
  } else {
    for (const [i, q] of l.questions.entries()) {
      if (!Q_KINDS.has(q.kind)) errors.push(`q[${i}].kind invalid: ${q.kind}`);
      if (!DIFFICULTIES.has(q.difficulty)) errors.push(`q[${i}].difficulty invalid: ${q.difficulty}`);
      if (!q.stem_en?.trim() || !q.stem_he?.trim()) errors.push(`q[${i}] stem required`);
    }
  }

  return errors;
}

/**
 * Known auto-generation filler that signals a broken/templated answer payload.
 * These strings leaked into acceptable_answers during an earlier batch job.
 */
const ANSWER_ARTIFACT_MARKERS = [
  're-substitute or verify units',
  'identify the rule from this lesson',
  'name the rule from this lesson',
];

/** True when a short_answer acceptable-answers list looks broken/garbage. */
export function acceptableAnswersLookBroken(list) {
  if (!Array.isArray(list) || list.length === 0) return true;
  let hasUsable = false;
  for (const raw of list) {
    if (typeof raw !== 'string') return true;
    const s = raw.trim();
    if (s.length === 0) return true;
    const lower = s.toLowerCase();
    if (ANSWER_ARTIFACT_MARKERS.some((m) => lower.includes(m))) return true;
    // A bare 1-char token (e.g. "6", "2", "-") can never be a safe fuzzy key.
    if (s.length >= 2) hasUsable = true;
  }
  return !hasUsable;
}

/** True when agent_hints is the structured object the runtime expects. */
export function agentHintsIsStructured(hints) {
  if (!hints || typeof hints !== 'object' || Array.isArray(hints)) return false;
  return (
    Array.isArray(hints.skill_atoms_unlocked) ||
    Array.isArray(hints.key_insights) ||
    Array.isArray(hints.common_misconceptions)
  );
}

/**
 * Strict validation for NEW / pilot-quality lessons. Intentionally separate from
 * `validateLesson` so the 207 grandfathered lessons keep seeding while pilot
 * content is held to the higher bar. Wire this into CI over touched/pilot files.
 */
export function validateLessonStrict(file, l) {
  const errors = validateLesson(file, l);

  if (!agentHintsIsStructured(l.agent_hints)) {
    errors.push('agent_hints must be a structured object (skill_atoms_unlocked / key_insights / common_misconceptions), not a string');
  }

  const questions = Array.isArray(l.questions) ? l.questions : [];
  for (const [i, q] of questions.entries()) {
    if (!Array.isArray(q.skill_atoms) || q.skill_atoms.length === 0) {
      errors.push(`q[${i}] must exercise >=1 skill_atom (planner sees mastery 0 otherwise)`);
    }
    if (q.kind === 'short_answer') {
      const list = q.answer_payload?.acceptable_answers;
      if (acceptableAnswersLookBroken(list)) {
        errors.push(`q[${i}] short_answer acceptable_answers look broken/templated`);
      }
    }
  }

  const kinds = new Set(questions.map((q) => q.kind));
  if (questions.length > 0 && kinds.size < 3) {
    errors.push(`question-kind diversity too low: ${kinds.size} distinct kinds (need >=3)`);
  }

  // Every atom taught should be exercised by >=1 question, else it is unobservable.
  const taught = new Set(l.agent_hints?.skill_atoms_unlocked ?? []);
  const exercised = new Set();
  for (const q of questions) for (const a of q.skill_atoms ?? []) exercised.add(a);
  for (const atom of taught) {
    if (!exercised.has(atom)) {
      errors.push(`taught atom '${atom}' is never exercised by a question`);
    }
  }

  return errors;
}

export function sectionContentScore(sections) {
  if (!Array.isArray(sections) || sections.length === 0) return 0;
  let score = sections.length;
  const kinds = new Set(sections.map((s) => s.kind));
  if (kinds.has('worked_example')) score += 3;
  if (kinds.has('definition')) score += 1;
  if (kinds.has('exercise_set')) score += 2;
  const bodyHe = sections.reduce((n, s) => n + (s.body_he_md?.length ?? 0), 0);
  if (bodyHe > 500) score += 2;
  return score;
}
