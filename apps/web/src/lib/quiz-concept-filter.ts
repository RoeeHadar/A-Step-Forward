import 'server-only';

import type { LearnerProfileRow } from '@/lib/neon-db';
import kg from '@/lib/kg-data.json';
import { getCategoryById } from '@/lib/curriculum-categories';
import { getFrontier } from '@/lib/plan-pacing';
import { canonicalConceptId } from '@/lib/plan-catalog';
import { isHeldOut } from '@/lib/school-scope';
import { learnerTrack } from '@/lib/weekly-question-bank';

interface KgConcept {
  id: string;
  subject: string;
  points_levels?: string[];
  prerequisites: string[];
}

const kgConcepts = (kg as unknown as { concepts: KgConcept[] }).concepts;
const kgById: Record<string, KgConcept> =
  (kg as unknown as { byId: Record<string, KgConcept> }).byId;

/** Mirror of /app/quiz allowedLevels — keeps server-side picks aligned with UI. */
export function allowedLevelsForProfile(
  pointsGroup: string | null | undefined,
  subjects?: string[] | null,
): Set<string> {
  let levels: Set<string>;
  switch (pointsGroup) {
    case '3pt':
      levels = new Set(['3pt']);
      break;
    case '4pt':
      levels = new Set(['3pt', '4pt']);
      break;
    case '5pt':
      levels = new Set(['3pt', '4pt', '5pt']);
      break;
    case 'hs_physics':
      levels = new Set(['hs_physics', '3pt', '4pt']);
      break;
    case 'calc1':
    case 'la':
    case 'physics1':
      levels = new Set(['3pt', '4pt', '5pt', 'calc1', 'la', 'hs_physics']);
      break;
    default:
      levels = new Set();
  }
  if (subjects?.includes('physics')) {
    levels.add('hs_physics');
  }
  return levels;
}

const SCHOOL_GOAL_TRACKS: Record<string, string> = {
  bagrut_math_3: '3pt',
  bagrut_math_4: '4pt',
  bagrut_math_5: '5pt',
};

/** Outside this learner's school exams. Never true for a prep or university goal. */
export function heldOutForLearner(
  conceptId: string,
  profile: Parameters<typeof learnerTrack>[0],
): boolean {
  // The same topic can carry a second id, like `uni_integration_techniques`.
  const ids = [conceptId, canonicalConceptId(conceptId) ?? conceptId];
  return learnerTrack(profile).goalKeys.some((key) =>
    ids.some((id) => isHeldOut(id, SCHOOL_GOAL_TRACKS[key])),
  );
}

/** Learner's school maths goals; empty for physics, prep and university. */
const schoolGoals = (profile: Parameters<typeof learnerTrack>[0]) =>
  learnerTrack(profile).goalKeys.filter((key) => key in SCHOOL_GOAL_TRACKS);

/**
 * School maths that is on the learner's level page or in their study plan, and
 * not outside the exams. The levels in kg-data.json are not used: they miss
 * logarithms at 4 units.
 */
export function taughtForSchoolExams(
  conceptId: string,
  profile: Parameters<typeof learnerTrack>[0],
): boolean {
  if (kgById[conceptId]?.subject !== 'math') return false;
  return schoolGoals(profile).some((goal) => {
    const track = SCHOOL_GOAL_TRACKS[goal]!;
    const taught =
      getCategoryById(`high_school_math_${track}`)?.concept_ids.includes(conceptId) ||
      getFrontier(goal)?.core.some((c) => c.id === conceptId);
    return Boolean(taught) && !isHeldOut(conceptId, track);
  });
}

/** The same, but limits only school maths: true for other subjects and learners. */
export function fitsSchoolExams(
  conceptId: string,
  profile: Parameters<typeof learnerTrack>[0],
): boolean {
  const concept = kgById[conceptId];
  if (!concept) return false;
  if (concept.subject !== 'math' || schoolGoals(profile).length === 0) return true;
  return taughtForSchoolExams(conceptId, profile);
}

export function conceptAllowedForProfile(
  conceptId: string,
  profile: LearnerProfileRow | null,
): boolean {
  const c = kgById[conceptId];
  if (!c || heldOutForLearner(conceptId, profile)) return false;
  const subjects = profile?.subjects ?? [];
  if (subjects.length > 0 && !subjects.includes(c.subject)) return false;
  const allowed = allowedLevelsForProfile(profile?.points_group, subjects);
  if (allowed.size === 0) return true;
  const cLevels = c.points_levels ?? [];
  return cLevels.length === 0 || cLevels.some((l) => allowed.has(l));
}

export function filterConceptIdsForProfile(
  ids: string[],
  profile: LearnerProfileRow | null,
): string[] {
  return ids.filter((id) => conceptAllowedForProfile(id, profile));
}

export function bootstrapConceptIdsForProfile(
  profile: LearnerProfileRow | null,
  limit = 6,
): string[] {
  const subjects =
    profile?.subjects && profile.subjects.length > 0 ? profile.subjects : ['math'];
  const subjectSet = new Set(subjects.map((s) => s.toLowerCase()));
  const roots = kgConcepts
    .filter((c) => subjectSet.has(c.subject) && c.prerequisites.length === 0)
    .map((c) => c.id);
  const candidates = roots.length > 0 ? roots : kgConcepts.map((c) => c.id);
  return filterConceptIdsForProfile(candidates, profile).slice(0, limit);
}
