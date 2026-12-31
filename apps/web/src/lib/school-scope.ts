/**
 * What the Ministry of Education programme asks of each school level in maths.
 * The lists, with their sources, are in school-scope.json. The builder of the
 * study plans (scripts/build-goal-frontiers.mjs) reads the same file.
 */
import scope from './school-scope.json';

export type SchoolTrack = '3pt' | '4pt' | '5pt';
export interface DroppedFromExams {
  /** The whole topic, so it also stays out of plans, practice and tests. */
  whole?: boolean;
  he: string;
  en: string;
}

const outside = scope.outside as Record<SchoolTrack, string[]>;
const dropped = scope.dropped_2027 as Record<SchoolTrack, Record<string, DroppedFromExams>>;

const isSchoolTrack = (track: string | null | undefined): track is SchoolTrack =>
  track === '3pt' || track === '4pt' || track === '5pt';

/** What the 2027 exams leave out of this topic at this level, if anything. */
export function droppedFrom2027(
  conceptId: string,
  track: string | null | undefined,
): DroppedFromExams | null {
  if (!isSchoolTrack(track)) return null;
  const byTopic = dropped[track];
  return Object.hasOwn(byTopic, conceptId) ? byTopic[conceptId]! : null;
}

/** Topics that plans, practice and tests must not give a student of this level. */
export function isHeldOut(conceptId: string, track: string | null | undefined): boolean {
  if (!isSchoolTrack(track)) return false;
  // `sequences_arithmetic__4pt` is one level's lesson on the topic `sequences_arithmetic`.
  const topic = conceptId.replace(/__\w+$/, '');
  return outside[track].includes(topic) || droppedFrom2027(topic, track)?.whole === true;
}

/**
 * The topics of one week of a saved plan. Older plans hold the university topic
 * `integrals_applications` instead of the two school topics it stood for, and put
 * it in the first weeks of 4 units, which is too early for a beginner.
 */
export function schoolTopicsOfWeek(
  conceptIds: string[],
  track: string | null | undefined,
  weekNum: number | null,
): string[] {
  if (track !== '4pt' && track !== '5pt') return conceptIds;
  const tooEarly = track === '4pt' && weekNum != null && weekNum <= 2 && conceptIds.length > 1;
  return [
    ...new Set(
      conceptIds.flatMap((id) => {
        if (id !== 'integrals_applications') return [id];
        return tooEarly ? [] : ['areas_between_curves', 'integrals_polynomial_rational'];
      }),
    ),
  ];
}
