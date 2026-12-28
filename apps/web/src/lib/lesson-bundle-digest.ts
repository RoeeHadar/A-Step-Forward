/**
 * Decides whether a Neon lesson needs the static bundle at all, without
 * loading it. Parsing the ~29 MB lessons-bundle.generated.json costs hundreds
 * of milliseconds of CPU on every server start, and `mergeLessonWithBundle`
 * returns the Neon lesson unchanged whenever Neon is at least as rich.
 *
 * The digest holds the only four numbers that merge compares. The generator
 * (scripts/generate-lessons-artifacts.mjs) writes it from the same loop as the
 * bundle; lesson-bundle-digest.test.ts asserts they agree.
 */
import digest from './lessons-digest.generated.json';
import { CONCEPT_ID_ALIASES, resolveConceptAlias } from './concept-aliases';
import { sectionContentScore } from './lesson-content-score';
import type { LessonWithQuestions } from './neon-db';

export interface LessonDigestEntry {
  /** sectionContentScore(lesson.sections) */
  score: number;
  title_he: number;
  summary_he: number;
  questions: number;
}

const byConceptId = new Map<string, LessonDigestEntry>(Object.entries(digest));

/** Id of the lesson getBundledLesson(conceptId) would return, in the same resolution order. */
export function bundledLessonId(conceptId: string): string | undefined {
  const mapped = Object.hasOwn(CONCEPT_ID_ALIASES, conceptId)
    ? CONCEPT_ID_ALIASES[conceptId]
    : undefined;
  return [conceptId, resolveConceptAlias(conceptId), mapped].find(
    (id) => id != null && byConceptId.has(id),
  );
}

/** False only when mergeLessonWithBundle(fromDb, conceptId) would return fromDb's own content. */
export function lessonNeedsBundle(
  fromDb: LessonWithQuestions | null,
  conceptId: string,
): boolean {
  const bundled = byConceptId.get(bundledLessonId(conceptId) ?? '');
  if (!bundled) return false;
  if (!fromDb) return true;
  const { lesson, questions } = fromDb;
  return (
    bundled.score > sectionContentScore(lesson.sections ?? []) ||
    bundled.title_he > (lesson.title_he?.length ?? 0) ||
    bundled.summary_he > (lesson.summary_he?.length ?? 0) ||
    bundled.questions > questions.length
  );
}
