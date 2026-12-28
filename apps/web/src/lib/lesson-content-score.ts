/**
 * Pure helpers shared by `lesson-bundle` (loads the full ~29 MB bundle) and
 * `lesson-bundle-digest` (does not). Keep this module free of JSON imports.
 */
import type { LessonAgentHints, LessonSection } from './neon-db';

/** True when agent_hints carries at least one field tutors/coaches consume. */
export function hasMeaningfulAgentHints(hints: LessonAgentHints | null | undefined): boolean {
  if (!hints) return false;
  if ((hints.key_insights?.length ?? 0) > 0) return true;
  if ((hints.common_misconceptions?.length ?? 0) > 0) return true;
  if ((hints.skill_atoms_unlocked?.length ?? 0) > 0) return true;
  if ((hints.prerequisites_to_check_before_teaching?.length ?? 0) > 0) return true;
  if ((hints.coach_drill_skills?.length ?? 0) > 0) return true;
  if ((hints.next_recommended?.length ?? 0) > 0) return true;
  if (hints.tutor_pacing_hint?.trim()) return true;
  if (hints.diagnostic_signals && Object.keys(hints.diagnostic_signals).length > 0) return true;
  return false;
}

export function sectionContentScore(sections: LessonSection[]): number {
  if (!sections?.length) return 0;
  let score = sections.length;
  const kinds = new Set(sections.map((s) => s.kind));
  if (kinds.has('worked_example')) score += 3;
  if (kinds.has('definition')) score += 1;
  if (kinds.has('exercise_set')) score += 2;
  const bodyHe = sections.reduce((n, s) => n + (s.body_he_md?.length ?? 0), 0);
  if (bodyHe > 500) score += 2;
  return score;
}
