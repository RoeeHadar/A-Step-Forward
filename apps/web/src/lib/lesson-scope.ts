/**
 * Which lessons are a student's own: the topics on their level's page, each in
 * the version written for that level. The chats use it to search, open and quote
 * the lesson the student would see, not one for another exam.
 */
import { CURRICULUM_CATEGORIES } from './curriculum-categories';
import {
  resolveLessonConceptId,
  resolveVariantLessonId,
  stripVariantSuffix,
} from './lesson-concept-resolve';
import { isConceptInLessonIndex, lessonIndexEntries } from './lesson-index';
import { isHeldOut } from './school-scope';

/** What the student studies for, as learnerTrack() in weekly-question-bank.ts gives it. */
export interface StudentTrack {
  goalKeys: string[];
  pointsGroup: string | null;
}

/** Level pages per goal or points group, with the track their lessons are written for. */
const PAGES: Record<string, { pages: string[]; track: string }> = {
  bagrut_math_3: { pages: ['high_school_math_3pt'], track: '3pt' },
  bagrut_math_4: { pages: ['high_school_math_4pt'], track: '4pt' },
  bagrut_math_5: { pages: ['high_school_math_5pt'], track: '5pt' },
  bagrut_physics: { pages: ['hs_physics'], track: 'hs_physics' },
  calculus1: { pages: ['calculus_1'], track: 'calc1' },
  linear_algebra: { pages: ['linear_algebra'], track: 'la' },
  university_prep: { pages: ['makhina', 'makhina_physics'], track: 'makhina' },
  physics1: { pages: ['university_physics_1'], track: 'university' },
};

function pagesFor(student: StudentTrack | null | undefined) {
  const keys = student?.goalKeys.filter((k) => Object.hasOwn(PAGES, k)) ?? [];
  if (keys.length === 0 && student?.pointsGroup && Object.hasOwn(PAGES, student.pointsGroup)) {
    keys.push(student.pointsGroup);
  }
  return keys.map((k) => PAGES[k]!);
}

const ownByTrack = new Map<string, Set<string>>();

function ownForPage({ pages, track }: { pages: string[]; track: string }): Set<string> {
  const known = ownByTrack.get(track);
  if (known) return known;
  const onPage = CURRICULUM_CATEGORIES.filter((c) => pages.includes(c.id)).flatMap((c) => [
    ...c.concept_ids,
    ...c.sections.flatMap((s) => s.concept_ids ?? []),
  ]);
  // Basics such as exponents have a lesson for the level without being on its page.
  const forTrack = lessonIndexEntries()
    .filter((l) => [l.math_track ?? []].flat().includes(track))
    .map((l) => l.id)
    .filter((id) => resolveVariantLessonId(id, track) === id);
  const own = new Set(
    [...onPage.map((id) => resolveVariantLessonId(id, track)), ...forTrack].filter(
      (id) => isConceptInLessonIndex(id) && !isHeldOut(stripVariantSuffix(id), track),
    ),
  );
  ownByTrack.set(track, own);
  return own;
}

/** Ids of the student's own lessons; null when we do not know what they study for. */
export function ownLessons(student: StudentTrack | null | undefined): Set<string> | null {
  const pages = pagesFor(student);
  if (pages.length === 0) return null;
  return new Set(pages.flatMap((p) => [...ownForPage(p)]));
}

/**
 * The lesson to open for a topic: the student's own version, or the general
 * lesson when there is none (or the topic is outside their studies).
 */
export function lessonIdForStudent(
  conceptId: string,
  student: StudentTrack | null | undefined,
): string {
  const own = ownLessons(student);
  for (const { track } of pagesFor(student)) {
    const id = resolveVariantLessonId(conceptId, track);
    if (own?.has(id)) return id;
  }
  if (own?.has(conceptId)) return conceptId;
  return resolveLessonConceptId(conceptId);
}
