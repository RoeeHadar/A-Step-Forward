/**
 * What the site knows about one student, in one shape for every reader:
 * practice, tests and the chats.
 *
 * Pure: no database. `student-picture-load.ts` reads the rows.
 *
 * `concept_mastery` alone cannot say what a student is good at. Its rows also
 * come from sign-up guesses and from lessons that were only read, and
 * `data_points` starts at 1 for all of them. So every claim here carries how
 * many answers stand behind it.
 */
import kg from '@/lib/kg-data.json';
import lessonsIndex from '@/lib/lessons-index.generated.json';
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { resolveConceptTitles } from '@/lib/concept-display-names';
import { conceptMatchesSubjects } from '@/lib/concept-scope';
import { getCategoryById } from '@/lib/curriculum-categories';
import { toIsoDateOnly } from '@/lib/goal-track';
import { canonicalConceptId } from '@/lib/plan-catalog';
import { getFrontier, hasFrontier } from '@/lib/plan-pacing';
import { isHeldOut, schoolTopicsOfWeek } from '@/lib/school-scope';
import type { LearnerProfileRow } from '@/lib/neon-db';
import { learnerTrack } from '@/lib/weekly-question-bank';

/**
 * What stands behind `standing`. none: nothing. thin: 1 or 2 recorded answers,
 * or the stored average says otherwise or is all there is; do not state as fact.
 * solid: 3 or more recorded answers.
 */
export type Evidence = 'none' | 'thin' | 'solid';
export type Standing = 'unknown' | 'weak' | 'growing' | 'strong';
export type LearningStyle = 'theory_first' | 'practice_first' | 'mixed';

/** One graded answer, newest or oldest first: the builder sorts. */
export interface AnswerRecord {
  conceptId: string;
  correct: boolean;
  /** Any time `Date` can read. The picture gives it back as ISO. */
  at: string;
  source: 'practice' | 'test';
  questionId: string | null;
  /** Null when it was not recorded. */
  hintsUsed: number | null;
  gaveUp: boolean;
  /** The start of the question, when it was kept. */
  question?: string | null;
}

export interface MasteryRecord {
  conceptId: string;
  score: number;
  dataPoints: number;
  lastActivity: string | null;
}

export interface ConceptPicture {
  conceptId: string;
  nameEn: string;
  /** Null when the catalog has no Hebrew name. */
  nameHe: string | null;
  standing: Standing;
  evidence: Evidence;
  /** Answers we are sure of, also when they do not settle the standing. */
  answers: number;
  /** Up to five latest recorded answers, oldest first. */
  recent: boolean[];
  lastAnswerAt: string | null;
  reviewDue: boolean;
}

export interface RecentMistake {
  conceptId: string;
  nameEn: string;
  nameHe: string | null;
  questionId: string | null;
  hintsUsed: number | null;
  gaveUp: boolean;
  /** The start of the question, in English, or null when it was not kept. */
  question: string | null;
  at: string;
}

export interface StudentPicture {
  goalKey: string | null;
  pointsGroup: string | null;
  examDate: string | null;
  /** Topics that belong to the student's goal, foundations first. */
  scope: string[];
  /** This week's topics from the plan that are in scope. */
  thisWeek: string[];
  /** Topics in scope, then this week's, then others on their track they answered. */
  concepts: ConceptPicture[];
  recentMistakes: RecentMistake[];
  howTheyLearn: {
    /** Null when they said they do not know, or were not asked. */
    style: LearningStyle | null;
    attentionMinutes: number | null;
    tutorMode: 'direct' | 'socratic' | null;
    /** 0 to 10, as they rated it. */
    anxiety: number | null;
    /** Answers given after a hint, and how many of those were right. */
    afterHint: { answers: number; correct: number };
    gaveUp: number;
  };
  /** True until there is one graded answer on a topic that belongs to them. */
  isNew: boolean;
}

export interface StudentPictureInput {
  profile: LearnerProfileRow | null;
  mastery: MasteryRecord[];
  answers: AnswerRecord[];
  activeWeekConceptIds: string[];
  activeWeekNumber?: number | null;
  now?: Date;
}

const RECENT = 5;
const SOLID_ANSWERS = 3;
const MISTAKES = 8;
const DAY_MS = 86_400_000;
/** Days until a topic is worth going over again. */
const REVIEW_AFTER_DAYS = { strong: 7, growing: 3 } as const;

/** Levels a student meets on each track, when the goal has no topic list. */
const LEVELS_BY_GROUP: Record<string, string[]> = {
  '3pt': ['3pt'],
  '4pt': ['3pt', '4pt'],
  '5pt': ['3pt', '4pt', '5pt'],
  hs_physics: ['hs_physics'],
  calc1: ['3pt', '4pt', '5pt', 'calc1'],
  la: ['3pt', '4pt', '5pt', 'la'],
  physics1: ['hs_physics', 'physics1'],
};

/** Lesson tracks named differently from the points group. */
const LESSON_TRACKS: Record<string, string[]> = { calc1: ['calc1', 'calculus1'] };

const kgConcepts = (
  kg as {
    concepts: Array<{
      id: string;
      subject: string;
      points_levels?: string[];
      prerequisites?: string[];
    }>;
  }
).concepts;
const levelsById = new Map(kgConcepts.map((c) => [c.id, c.points_levels ?? []]));
const tracksById = new Map<string, string[]>();
for (const l of lessonsIndex as Array<{ id: string; math_track?: string[] | string | null }>) {
  // A level's own lesson (`limits_at_infinity__5pt`) puts its topic on that level too.
  for (const id of new Set([l.id, l.id.replace(/__\w+$/, '')])) {
    tracksById.set(id, [...(tracksById.get(id) ?? []), ...[l.math_track ?? []].flat()]);
  }
}

function uniqueByTopic(ids: string[]): string[] {
  const seen = new Set<string>();
  return ids.filter((id) => {
    const key = catalogDedupeKey(id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Steps from the first topic. The goal lists put a topic first when its base is not on the list. */
const depthOf = (() => {
  const needs = new Map(kgConcepts.map((c) => [c.id, c.prerequisites ?? []]));
  const known = new Map<string, number>();
  const depth = (id: string): number => {
    const found = known.get(id);
    if (found !== undefined) return found;
    known.set(id, 0); // Stops a circle.
    const d = Math.max(-1, ...(needs.get(id) ?? []).map(depth)) + 1;
    known.set(id, d);
    return d;
  };
  return depth;
})();
const foundationsFirst = (ids: string[]) => [...ids].sort((a, b) => depthOf(a) - depthOf(b));

function resolveScope(profile: LearnerProfileRow | null, goalKey: string | null): string[] {
  const frontier = getFrontier(goalKey);
  if (frontier) return foundationsFirst(uniqueByTopic(frontier.core.map((c) => c.id)));
  const levels = LEVELS_BY_GROUP[profile?.points_group ?? ''];
  if (!levels) return [];
  const subjects = profile?.subjects ?? [];
  return foundationsFirst(
    uniqueByTopic(
      kgConcepts
        .filter((c) => (c.points_levels ?? []).some((l) => levels.includes(l)))
        .map((c) => c.id)
        .filter((id) => conceptMatchesSubjects(id, subjects)),
    ),
  );
}

/**
 * Beyond the core list: on the student's own track, by the topic catalog or by
 * the lesson index (some lessons, like complex numbers, are only there). Ids
 * neither one knows are not topics, such as question ids of mock exams.
 */
function onTrack(conceptId: string, group: string | null, subjects: string[]): boolean {
  const ids = [conceptId, catalogDedupeKey(conceptId)];
  const levels = ids.flatMap((id) => levelsById.get(id) ?? []);
  const tracks = ids.flatMap((id) => tracksById.get(id) ?? []);
  if (!ids.some((id) => levelsById.has(id) || tracksById.has(id))) return false;
  // A track names its subject; lesson subjects ("calculus_1") do not match the profile's.
  if (!group) return conceptMatchesSubjects(conceptId, subjects);
  // The level's page also lists topics whose tags miss the level, like derivative rules at 4 units.
  const page = getCategoryById(`high_school_math_${group}`)?.concept_ids ?? [];
  return (
    page.includes(conceptId) ||
    levels.includes(group) ||
    (LESSON_TRACKS[group] ?? [group]).some((t) => tracks.includes(t))
  );
}

function standingOf(share: number): Standing {
  if (share < 0.6) return 'weak';
  return share >= 0.8 ? 'strong' : 'growing';
}

const ORDER: Standing[] = ['weak', 'growing', 'strong'];

/**
 * Lesson answers are only kept inside an average. A right answer adds 0.7 or
 * 0.75 and a wrong one 0.3 or 0.35, but the first point may be a sign-up guess,
 * a lesson that was only read or a test score, anywhere from 0 to 1. So count
 * which numbers of right answers fit the average, and return the lowest and the
 * highest standing they allow. Null when no number fits, or nothing was answered.
 */
function rangeFromAverage(row: MasteryRecord | undefined): [Standing, Standing] | null {
  const n = (row?.dataPoints ?? 0) - 1;
  if (!row || n < 1) return null;
  const sum = row.score * row.dataPoints;
  // The database rounds to four decimals after every answer.
  const slack = (0.00005 * row.dataPoints ** 2) / 0.4 + 1e-6;
  const fewest = Math.max(0, Math.ceil((sum - 1 - 0.35 * n) / 0.4 - slack));
  const most = Math.min(n, Math.floor((sum - 0.3 * n) / 0.4 + slack));
  return fewest > most ? null : [standingOf(fewest / n), standingOf(most / n)];
}

/**
 * Three recorded answers decide, because they are the latest known ones. They
 * are solid unless the average rules out what they say. With fewer, the average
 * speaks when it cannot be both weak and not weak, but never as solid: a weekly
 * test or a repeated sign-up also overwrites it.
 */
function judge(
  own: AnswerRecord[],
  row: MasteryRecord | undefined,
): { standing: Standing; evidence: Evidence } {
  const latest = own.slice(-RECENT);
  const recorded = standingOf(latest.filter((a) => a.correct).length / (latest.length || 1));
  const range = rangeFromAverage(row);
  if (own.length >= SOLID_ANSWERS) {
    const at = ORDER.indexOf(recorded);
    const fits = !range || (ORDER.indexOf(range[0]) <= at && at <= ORDER.indexOf(range[1]));
    return { standing: recorded, evidence: fits ? 'solid' : 'thin' };
  }
  if (range && (range[0] !== 'weak' || range[1] === 'weak')) {
    return { standing: range[0], evidence: 'thin' };
  }
  if (own.length > 0) return { standing: recorded, evidence: 'thin' };
  return { standing: 'unknown', evidence: 'none' };
}

/**
 * Topic names come from lesson titles, which name the lesson's own level
 * ("— יסודות 3 יח׳"). A 5-unit student must not read that as their level.
 */
/** For screens: the Hebrew name, or the English one when there is none. */
export function topicNames(conceptId: string): { en: string; he: string } {
  const { nameEn, nameHe } = namesOf(conceptId);
  return { en: nameEn, he: nameHe ?? nameEn };
}

function namesOf(conceptId: string): { nameEn: string; nameHe: string | null } {
  const titles = resolveConceptTitles(conceptId);
  const clean = (title: string) =>
    title
      .replace(/\s*—[^—]*\d\s*(?:יח|pt\b|-?units?\b).*$/i, '')
      .replace(/\s*\([^()]*\d\s*(?:יח|pt\b|-?units?\b)[^()]*\)/i, '')
      .trim() || title;
  return { nameEn: clean(titles.title_en), nameHe: titles.title_he && clean(titles.title_he) };
}

function numberOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function time(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

function isoOrNull(value: string | null | undefined): string | null {
  const t = time(value);
  return t > 0 ? new Date(t).toISOString() : null;
}

/** The nearest exam still ahead. A date that has passed says nothing. */
function nextExam(profile: LearnerProfileRow | null, now: number): string | null {
  const today = new Date(now).toISOString().slice(0, 10);
  const dates = [toIsoDateOnly(profile?.next_test_date), toIsoDateOnly(profile?.final_goal_date)];
  return dates.filter((d): d is string => d != null && d >= today).sort()[0] ?? null;
}

/** The student's own topics. The picture can only ever show answers on a topic that `belongs`. */
export function learnerTopics(profile: LearnerProfileRow | null) {
  const goalKey = learnerTrack(profile).goalKeys.find(hasFrontier) ?? null;
  const scope = resolveScope(profile, goalKey);
  const scopeKeys = new Set(scope.map(catalogDedupeKey));
  // The goal decides the topics, so it also decides the track.
  const pointsGroup = getFrontier(goalKey)?.points_group ?? profile?.points_group ?? null;
  const subjects = profile?.subjects ?? [];
  // Without a profile we cannot tell what belongs, so no topic is claimed.
  // Answered or planned before, but not in their school exams: left out as well.
  const examTrack = goalKey?.startsWith('bagrut_math_') ? pointsGroup : null;
  const belongs = (id: string) =>
    profile != null &&
    !isHeldOut(id, examTrack) &&
    // A university id for such a topic, like `uni_integration_techniques`.
    !isHeldOut(canonicalConceptId(id) ?? id, examTrack) &&
    (scopeKeys.has(catalogDedupeKey(id)) || onTrack(id, pointsGroup, subjects));
  return { goalKey, scope, pointsGroup, examTrack, belongs };
}

export function buildStudentPicture(input: StudentPictureInput): StudentPicture {
  const { profile } = input;
  const now = (input.now ?? new Date()).getTime();
  const { goalKey, scope, pointsGroup, examTrack, belongs } = learnerTopics(profile);
  const thisWeek = uniqueByTopic(
    schoolTopicsOfWeek(input.activeWeekConceptIds, examTrack, input.activeWeekNumber ?? null),
  ).filter(belongs);

  const answers = [...input.answers].sort((a, b) => time(a.at) - time(b.at));
  const answersByTopic = new Map<string, AnswerRecord[]>();
  for (const a of answers) {
    const key = catalogDedupeKey(a.conceptId);
    answersByTopic.set(key, [...(answersByTopic.get(key) ?? []), a]);
  }
  const masteryByTopic = new Map<string, MasteryRecord>();
  for (const m of input.mastery) {
    const key = catalogDedupeKey(m.conceptId);
    const other = masteryByTopic.get(key);
    // Two ids for one topic: keep the row with more behind it.
    if (!other || m.dataPoints > other.dataPoints) masteryByTopic.set(key, m);
  }

  const touched = [
    ...answers.map((a) => a.conceptId),
    ...input.mastery.filter((m) => m.dataPoints > 1).map((m) => m.conceptId),
  ].filter(belongs);

  const concepts = uniqueByTopic([...scope, ...thisWeek, ...touched]).map(
    (conceptId): ConceptPicture => {
      const key = catalogDedupeKey(conceptId);
      const own = answersByTopic.get(key) ?? [];
      const row = masteryByTopic.get(key);
      // The first data point may be a guess or a lesson that was only read.
      const count = Math.max(own.length, (row?.dataPoints ?? 0) - 1, 0);
      const { standing, evidence } = judge(own, row);
      const lastAnswerAt =
        isoOrNull(own.at(-1)?.at) ?? (count > 0 ? isoOrNull(row?.lastActivity) : null);
      // Lesson work since then counts too, even when the answers are not recorded.
      const lastSeen = count > 0 ? Math.max(time(lastAnswerAt), time(row?.lastActivity)) : 0;
      const wait =
        standing === 'strong' || standing === 'growing' ? REVIEW_AFTER_DAYS[standing] : null;
      return {
        conceptId,
        ...namesOf(conceptId),
        standing,
        evidence,
        answers: count,
        recent: own.slice(-RECENT).map((a) => a.correct),
        lastAnswerAt,
        reviewDue: wait != null && lastSeen > 0 && now - lastSeen >= wait * DAY_MS,
      };
    },
  );
  const idByTopic = new Map(concepts.map((c) => [catalogDedupeKey(c.conceptId), c.conceptId]));

  const recentMistakes = answers
    .filter((a) => !a.correct && belongs(a.conceptId))
    .slice(-MISTAKES)
    .reverse()
    .map(
      (a): RecentMistake => ({
        conceptId: idByTopic.get(catalogDedupeKey(a.conceptId)) ?? a.conceptId,
        ...namesOf(idByTopic.get(catalogDedupeKey(a.conceptId)) ?? a.conceptId),
        questionId: a.questionId,
        hintsUsed: a.hintsUsed,
        gaveUp: a.gaveUp,
        question: a.question ?? null,
        at: isoOrNull(a.at) ?? a.at,
      }),
    );

  const personality = (profile?.personality_profile ?? {}) as Record<string, unknown>;
  const style = profile?.preferred_style;
  const mode = personality.tutor_mode;
  // Same topics as above, so this never speaks of answers the rest leaves out.
  const theirs = answers.filter((a) => belongs(a.conceptId));
  const hinted = theirs.filter((a) => (a.hintsUsed ?? 0) > 0 && !a.gaveUp);

  return {
    goalKey,
    pointsGroup,
    examDate: nextExam(profile, now),
    scope,
    thisWeek,
    concepts,
    recentMistakes,
    howTheyLearn: {
      style:
        style === 'theory_first' || style === 'practice_first' || style === 'mixed' ? style : null,
      attentionMinutes:
        numberOrNull(personality.attention_span_min) ?? numberOrNull(profile?.attention_span),
      tutorMode: mode === 'direct' || mode === 'socratic' ? mode : null,
      anxiety: numberOrNull((profile?.mental_state as { anxiety?: unknown } | null)?.anxiety),
      afterHint: { answers: hinted.length, correct: hinted.filter((a) => a.correct).length },
      gaveUp: theirs.filter((a) => a.gaveUp).length,
    },
    // A profile that could not be read does not make someone new.
    isNew: concepts.every((c) => c.answers === 0) && (profile != null || answers.length === 0),
  };
}
