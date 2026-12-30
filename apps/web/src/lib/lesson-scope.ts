/**
 * Which lessons are a student's own: the topics of their study plan and their
 * level, each in the version written for that level. The chats use it to search, open and quote
 * the lesson the student would see, not one for another exam.
 */
import { CURRICULUM_CATEGORIES } from './curriculum-categories';
import kg from './kg-data.json';
import {
  resolveLessonConceptId,
  resolveVariantLessonId,
  stripVariantSuffix,
} from './lesson-concept-resolve';
import { isConceptInLessonIndex, lessonIndexEntries } from './lesson-index';
import { getFrontier } from './plan-pacing';
import { isHeldOut } from './school-scope';

/** What the student studies for, as learnerTrack() in weekly-question-bank.ts gives it. */
export interface StudentTrack {
  goalKeys: string[];
  pointsGroup: string | null;
}

interface Studies {
  /** Goal key of the study plan. */
  plan: string;
  /** Level pages under /learn. */
  pages: string[];
  /** Picks the version of a lesson. */
  track: string;
  /** What lessons and topics written for it are tagged with, when not the track. */
  tags?: string[];
}

/** Per goal, and per points group for a student without one. */
const STUDIES: Record<string, Studies> = {
  bagrut_math_3: { plan: 'bagrut_math_3', pages: ['high_school_math_3pt'], track: '3pt' },
  bagrut_math_4: { plan: 'bagrut_math_4', pages: ['high_school_math_4pt'], track: '4pt' },
  bagrut_math_5: { plan: 'bagrut_math_5', pages: ['high_school_math_5pt'], track: '5pt' },
  bagrut_physics: { plan: 'bagrut_physics', pages: ['hs_physics'], track: 'hs_physics' },
  calculus1: {
    plan: 'calculus1', pages: ['calculus_1'], track: 'calc1', tags: ['calc1', 'calculus1'],
  },
  linear_algebra: { plan: 'linear_algebra', pages: ['linear_algebra'], track: 'la' },
  university_prep: {
    plan: 'university_prep', pages: ['makhina', 'makhina_physics'], track: 'makhina',
  },
  physics1: { plan: 'physics1', pages: ['university_physics_1'], track: 'physics1' },
};

const kgConcepts = (kg as { concepts: Array<{ id: string; points_levels?: string[] }> }).concepts;

function studiesOf(student: StudentTrack | null | undefined) {
  const keys = student?.goalKeys.filter((k) => Object.hasOwn(STUDIES, k)) ?? [];
  if (keys.length === 0 && student?.pointsGroup && Object.hasOwn(STUDIES, student.pointsGroup)) {
    keys.push(student.pointsGroup);
  }
  return keys.map((k) => STUDIES[k]!);
}

const known = new Map<string, Set<string>>();

function ownFor(studies: Studies): Set<string> {
  const { plan, pages, track, tags = [track] } = studies;
  const cached = known.get(plan);
  if (cached) return cached;
  // No one list is complete: areas between curves is in the 5-unit plan but not
  // on the page, and exponents has a 5-unit lesson without being in either.
  const topics = [
    ...(getFrontier(plan)?.core.map((c) => c.id) ?? []),
    ...CURRICULUM_CATEGORIES.filter((c) => pages.includes(c.id)).flatMap((c) => [
      ...c.concept_ids,
      ...c.sections.flatMap((s) => s.concept_ids ?? []),
    ]),
    ...kgConcepts.filter((c) => c.points_levels?.some((l) => tags.includes(l))).map((c) => c.id),
  ];
  const tagged = lessonIndexEntries()
    .filter((l) => [l.math_track ?? []].flat().some((t) => tags.includes(t)))
    .map((l) => l.id)
    .filter((id) => resolveVariantLessonId(id, track) === id);
  const own = new Set(
    [
      ...topics.filter((id) => !isHeldOut(id, track)).map((id) => resolveVariantLessonId(id, track)),
      ...tagged,
    ].filter((id) => isConceptInLessonIndex(id) && !isHeldOut(stripVariantSuffix(id), track)),
  );
  known.set(plan, own);
  return own;
}

/** Ids of the student's own lessons; null when we do not know what they study for. */
export function ownLessons(student: StudentTrack | null | undefined): Set<string> | null {
  const studies = studiesOf(student);
  if (studies.length === 0) return null;
  return new Set(studies.flatMap((p) => [...ownFor(p)]));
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
  for (const { track } of studiesOf(student)) {
    const id = resolveVariantLessonId(conceptId, track);
    if (own?.has(id)) return id;
  }
  if (own?.has(conceptId)) return conceptId;
  return resolveLessonConceptId(conceptId);
}
