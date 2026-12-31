import type { LessonPointsLevel } from './neon-db';

export const LEVEL_ORDER: LessonPointsLevel[] = ['3pt', '4pt', '5pt', 'hs_physics', 'calc1', 'la', 'uni'];
const SCHOOL: LessonPointsLevel[] = ['3pt', '4pt', '5pt'];

/** The questions of a lesson that suit the learner's level. A question without a level suits everyone. */
export function questionsForLevel<Q extends { points_level_min?: string | null }>(
  questions: Q[],
  level: LessonPointsLevel | null | undefined,
): Q[] {
  if (!level) return questions;
  const own = LEVEL_ORDER.indexOf(level);
  const fits = questions.filter(
    ({ points_level_min: min }) => !min || own >= LEVEL_ORDER.indexOf(min as LessonPointsLevel),
  );
  if (!SCHOOL.includes(level)) return fits;
  // Lessons write university level as 'university', which is not in the order above. School students
  // don't get those questions, unless the lesson has nothing else.
  const school = fits.filter((q) => q.points_level_min !== 'university');
  return school.length ? school : fits;
}
