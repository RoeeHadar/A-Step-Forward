/**
 * Picks weekly-test questions that are already written, so the test opens at
 * once instead of waiting for AI. Every question is about a topic in the
 * learner's week, at their level, and has a worked solution to grade against.
 */
import { createHash } from 'node:crypto';
import type { ExamStyleItem } from './exam-style-corpus';
import type { LessonQuestionRow } from './neon-db';

export type LessonBankQuestion = Pick<
  LessonQuestionRow,
  | 'id'
  | 'kind'
  | 'difficulty'
  | 'stem_en'
  | 'stem_he'
  | 'rubric_en'
  | 'rubric_he'
  | 'explanation_en'
  | 'explanation_he'
> & { concept_id: string; points_level_min?: string | null };

export type AuthoredPick =
  | { source: 'exam_corpus'; concept_id: string; item: ExamStyleItem }
  | { source: 'lesson_bank'; concept_id: string; item: LessonBankQuestion };

export interface PickAuthoredInput {
  /** The week's topics, already limited to the learner's level. */
  conceptIds: string[];
  prerequisitesOf: (conceptId: string) => string[];
  goalKey: string | null;
  pointsGroup: string | null;
  examItems: readonly ExamStyleItem[];
  lessonQuestions: LessonBankQuestion[];
  count: number;
  /** How many times this week's test was already taken. */
  rotation: number;
}

const SCHOOL_LEVELS = ['3pt', '4pt', '5pt'];

/** A question marked for a higher level than the learner's is never picked. */
export function questionFitsLevel(
  min: string | null | undefined,
  pointsGroup: string | null,
): boolean {
  if (!min || min === 'hs_physics') return true;
  const need = SCHOOL_LEVELS.indexOf(min);
  const has = SCHOOL_LEVELS.indexOf(pointsGroup ?? '');
  // University levels are for university learners only.
  if (need < 0) return pointsGroup != null && has < 0 && pointsGroup !== 'hs_physics';
  return has < 0 || need <= has;
}

/**
 * Some lesson questions only make sense next to their lesson.
 * "שיעור ה-x" is a coordinate, not a lesson.
 */
const NEEDS_LESSON = /[בה]שיעור(?!י|\s+ה-?\s*\$?[a-z])|\blesson\b/i;

function usableLessonQuestion(q: LessonBankQuestion, pointsGroup: string | null): boolean {
  return (
    (q.kind === 'open' || q.kind === 'derivation') &&
    q.difficulty !== 'easy' &&
    Boolean(q.stem_he?.trim() && q.stem_en?.trim()) &&
    Boolean(q.explanation_he?.trim() && q.explanation_en?.trim()) &&
    !NEEDS_LESSON.test(q.stem_he) &&
    !NEEDS_LESSON.test(q.stem_en) &&
    questionFitsLevel(q.points_level_min, pointsGroup)
  );
}

function withPrerequisites(
  conceptIds: string[],
  prerequisitesOf: (id: string) => string[],
): Set<string> {
  const seen = new Set<string>();
  const queue = [...conceptIds];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...prerequisitesOf(id));
  }
  return seen;
}

const order = (id: string) => createHash('sha256').update(id).digest('hex');

export function pickAuthoredQuestions(input: PickAuthoredInput): AuthoredPick[] {
  const { conceptIds, goalKey, pointsGroup, count, rotation } = input;
  if (conceptIds.length === 0 || count <= 0) return [];
  // An exam item can span topics. All must be this week's or come before them.
  const known = withPrerequisites(conceptIds, input.prerequisitesOf);

  const placed = new Set<string>();
  const pools = conceptIds.map((conceptId) => {
    const exam = input.examItems.filter(
      (it) =>
        !placed.has(it.id) &&
        (it.parts?.length ?? 0) >= 2 &&
        it.concept_ids.includes(conceptId) &&
        it.concept_ids.every((c) => known.has(c)) &&
        (!goalKey || it.goal_keys.includes(goalKey)),
    );
    const lesson = input.lessonQuestions.filter(
      (q) =>
        q.concept_id === conceptId && !placed.has(q.id) && usableLessonQuestion(q, pointsGroup),
    );
    for (const x of [...exam, ...lesson]) placed.add(x.id);
    const byOrder = (a: { id: string }, b: { id: string }) =>
      order(a.id).localeCompare(order(b.id));
    const pool: AuthoredPick[] = [
      ...exam
        .sort(byOrder)
        .map((item) => ({ source: 'exam_corpus' as const, concept_id: conceptId, item })),
      ...lesson
        .sort(byOrder)
        .map((item) => ({ source: 'lesson_bank' as const, concept_id: conceptId, item })),
    ];
    // A retake starts where the last test stopped.
    const start = pool.length > 0 ? (rotation * Math.ceil(count / conceptIds.length)) % pool.length : 0;
    return [...pool.slice(start), ...pool.slice(0, start)];
  });

  // One question per topic in turn, so no topic takes over the test.
  const picked: AuthoredPick[] = [];
  const depth = Math.max(...pools.map((p) => p.length));
  for (let i = 0; i < depth; i += 1) {
    for (const pool of pools) {
      const next = pool[i];
      if (next && picked.length < count) picked.push(next);
    }
  }
  return picked;
}
