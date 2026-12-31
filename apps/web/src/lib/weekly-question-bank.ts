/**
 * Picks weekly-test questions that are already written, so the test opens at
 * once instead of waiting for AI. Every question is about a topic in the
 * learner's week, at their level, and has a worked solution to grade against.
 */
import { createHash } from 'node:crypto';
import type { ExamStyleItem } from './exam-style-corpus';
import { isClearlyNonBagrutGoalText } from './goal-track';
import type { LearnerProfileRow, LessonQuestionRow } from './neon-db';
import type { Standing, StudentPicture } from './student-picture';
import {
  goalKeyToPointsGroup,
  inferGoalKeyFromGoalText,
  isValidGoalKey,
  ONBOARDING_GOALS,
} from './plan-catalog';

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
  /** A topic taught only at university. */
  isUniversityTopic: (conceptId: string) => boolean;
  /** Exam items are picked only for these goals. */
  goalKeys: string[];
  pointsGroup: string | null;
  examItems: readonly ExamStyleItem[];
  lessonQuestions: LessonBankQuestion[];
  count: number;
  /** Bank questions in this week's earlier tests, with the last attempt that had them. */
  asked: ReadonlyMap<string, number>;
  /** What the learner's answers so far say about a topic. */
  standingOf: (conceptId: string) => Standing;
  /** How the learner works best. */
  habits?: TestHabits;
}

export interface TestHabits {
  /** Two full questions at most, not three. */
  short: boolean;
  /** Open with the picked topic they know best, not the one they are weakest in. */
  gentleStart: boolean;
}

/** Short concentration or a lot of stress about tests, as the learner told us. */
export function testHabits(how: StudentPicture['howTheyLearn'] | undefined): TestHabits {
  const stressed = (how?.anxiety ?? 0) >= 7;
  const minutes = how?.attentionMinutes ?? null;
  return { short: stressed || (minutes != null && minutes <= 25), gentleStart: stressed };
}

/**
 * What the learner is studying for. `profile.goal` is display text such as
 * "Pass Bagrut — Math 5pt"; onboarding keeps the key in personality_profile.
 */
export function learnerTrack(
  profile: Pick<LearnerProfileRow, 'goal' | 'points_group' | 'subjects' | 'personality_profile'> | null,
): { goalKeys: string[]; pointsGroup: string | null } {
  const stored = profile?.personality_profile?.goal_key;
  const fromLevel = ONBOARDING_GOALS.find(
    (g) => g.points_group != null && g.points_group === profile?.points_group,
  )?.key;
  // A goal rewritten later can leave an old bagrut key behind.
  const key = isClearlyNonBagrutGoalText(profile?.goal)
    ? inferGoalKeyFromGoalText(profile?.goal)
    : [stored, profile?.goal].find(
        (k): k is string => typeof k === 'string' && isValidGoalKey(k),
      ) ?? fromLevel;
  const goalKeys = new Set<string>(key ? [key] : []);
  // Onboarding asks for the goal and the units apart. The units decide the maths.
  if (key?.startsWith('bagrut_') && fromLevel?.startsWith('bagrut_math_')) {
    if (key !== 'bagrut_physics') goalKeys.delete(key);
    goalKeys.add(fromLevel);
  }
  if (profile?.subjects?.includes('physics')) goalKeys.add('bagrut_physics');
  return {
    goalKeys: [...goalKeys],
    pointsGroup: profile?.points_group ?? goalKeyToPointsGroup(key),
  };
}

const SCHOOL_LEVELS = ['3pt', '4pt', '5pt'];

/** A question marked for a higher level than the learner's is never picked. */
export function questionFitsLevel(
  min: string | null | undefined,
  pointsGroup: string | null,
  universityTopic: boolean,
): boolean {
  if (!min || min === 'hs_physics') return true;
  const need = SCHOOL_LEVELS.indexOf(min);
  const has = SCHOOL_LEVELS.indexOf(pointsGroup ?? '');
  // University levels are for university topics and university learners.
  if (need < 0) {
    return universityTopic || (pointsGroup != null && has < 0 && pointsGroup !== 'hs_physics');
  }
  return has < 0 || need <= has;
}

/**
 * Lesson questions that cannot stand in a test, from reading all 321 school
 * ones on Dec 30, 2026. They stay in the lessons.
 */
const NOT_FOR_A_TEST = [
  // Needs its lesson. "שיעור ה-x" is a coordinate, and "שיעורי" is rates.
  /שיעור(?!י|\s+ה-?\s*\$?[a-z])|\blesson\b/i,
  /תרגיל מסלול|תארו מסלול גזירה|reasoning יצירתי/,
  // Asks the learner to write the question, so there is nothing fixed to grade.
  /(המציאו|צרו|תכננו|כתבו) (שאלת|בעיית|התנגשות)|קחו נוסחת|חברו שני וקטורים לא מקבילים/,
  // Only makes sense next to the lesson's own text or data.
  /לפני חיבור רצועות|^גזרו אחוז בין|^הסבירו איך מגיעים ל-/,
  // Talks about a drawing that is not shown.
  /בהינתן סקיצה|בסקיצת גרף|נתון שרטוט|מתוך דיאגרמת הכוחות|מגרף נתון|מהגרף של \$y=f/,
];

/** University methods inside school topics. */
const ABOVE_SCHOOL = [
  /\bMCT\b|נקודת השבת|הוכח שהגבול קיים/, // convergence proofs
  /varepsilon|\\tan\(2x\)\}\{x\}/, // limits beyond the school course
  /שיטת המעטפת|גזירה לוגריתמית/, // shell method, logarithmic differentiation
];

/** Questions filed under the wrong topic. */
const wrongTopic = (q: LessonBankQuestion) =>
  q.concept_id === 'sequences_geometric' && q.stem_he.includes('סדרה חשבונית');

/** Whether a lesson's question can stand in a test, away from its lesson. */
export const standsInTest = (
  q: Pick<LessonBankQuestion, 'stem_he' | 'stem_en'>,
  forSchool: boolean,
): boolean =>
  !NOT_FOR_A_TEST.some((re) => re.test(q.stem_he) || re.test(q.stem_en)) &&
  !(forSchool && ABOVE_SCHOOL.some((re) => re.test(q.stem_he)));

function usableLessonQuestion(
  q: LessonBankQuestion,
  pointsGroup: string | null,
  universityTopic: boolean,
): boolean {
  const forSchool = !questionFitsLevel('uni', pointsGroup, universityTopic);
  return (
    (q.kind === 'open' || q.kind === 'derivation') &&
    q.difficulty !== 'easy' &&
    Boolean(q.stem_he?.trim() && q.stem_en?.trim()) &&
    Boolean(q.explanation_he?.trim() && q.explanation_en?.trim()) &&
    standsInTest(q, forSchool) &&
    !wrongTopic(q) &&
    questionFitsLevel(q.points_level_min, pointsGroup, universityTopic)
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
  const { conceptIds, goalKeys, pointsGroup, count, asked, standingOf } = input;
  if (conceptIds.length === 0 || count <= 0) return [];
  // An exam item can span topics. week_topics says where it fits; without it,
  // every topic must be this week's or come before them.
  const known = withPrerequisites(conceptIds, input.prerequisitesOf);

  const placed = new Set<string>();
  const pools: AuthoredPick[][] = conceptIds.map((conceptId) => {
    const exam = input.examItems.filter(
      (it) =>
        !placed.has(it.id) &&
        (it.parts?.length ?? 0) >= 2 &&
        (it.week_topics
          ? it.week_topics.includes(conceptId)
          : it.concept_ids.includes(conceptId) && it.concept_ids.every((c) => known.has(c))) &&
        it.goal_keys.some((key) => goalKeys.includes(key)),
    );
    const lesson = input.lessonQuestions.filter(
      (q) =>
        q.concept_id === conceptId &&
        !placed.has(q.id) &&
        // Topics the plans hold twice have the same lesson, with other question ids.
        !placed.has(q.stem_he) &&
        usableLessonQuestion(q, pointsGroup, input.isUniversityTopic(conceptId)),
    );
    for (const x of [...exam, ...lesson]) placed.add(x.id).add(x.stem_he);
    const byOrder = (a: { id: string }, b: { id: string }) =>
      order(a.id).localeCompare(order(b.id));
    // Their own level first. Then the easier question while a topic is weak or
    // new, and the harder one once they are getting it right.
    const standing = standingOf(conceptId);
    const harderFirst = standing === 'growing' || standing === 'strong' ? -1 : 1;
    const byFit = (a: ExamStyleItem, b: ExamStyleItem) =>
      Number(b.level === pointsGroup) - Number(a.level === pointsGroup) ||
      harderFirst * (hardness(a) - hardness(b)) ||
      byOrder(a, b);
    return [
      ...exam
        .sort(byFit)
        .map((item) => ({ source: 'exam_corpus' as const, concept_id: conceptId, item })),
      ...lesson
        .sort(byOrder)
        .map((item) => ({ source: 'lesson_bank' as const, concept_id: conceptId, item })),
    ] satisfies AuthoredPick[];
  });

  // In a topic, questions never asked come first, then those asked longest ago.
  // Topics follow the same rule, and between equals the weak ones come first.
  const lastAsked = (p: AuthoredPick) => asked.get(p.item.id) ?? -1;
  const next = pools
    .filter((pool) => pool.length > 0)
    .map((pool) => ({
      picks: [...pool].sort((a, b) => lastAsked(a) - lastAsked(b)),
      asked: Math.max(...pool.map(lastAsked)),
      strength: STRENGTH[standingOf(pool[0]!.concept_id)],
    }))
    .sort((a, b) => a.asked - b.asked || a.strength - b.strength);
  const picks = takeInTurn(next.map((n) => n.picks), count, input.habits?.short ? 2 : MAX_LOAD);
  if (!input.habits?.gentleStart) return picks;
  return picks.sort(
    (a, b) => STRENGTH[standingOf(b.concept_id)] - STRENGTH[standingOf(a.concept_id)],
  );
}

const HARDNESS = ['easy', 'medium', 'hard', 'very_hard'];
const hardness = (it: ExamStyleItem) => HARDNESS.indexOf(it.difficulty);

const STRENGTH: Record<Standing, number> = { weak: 0, growing: 1, unknown: 1, strong: 2 };

/** A test holds this many multi-part questions; a single question counts as half. */
const MAX_LOAD = 3;
const load = (p: AuthoredPick) => (p.source === 'exam_corpus' ? 1 : 0.5);

/** One question per topic in turn, so no topic takes over the test. */
function takeInTurn(pools: AuthoredPick[][], count: number, maxLoad: number): AuthoredPick[] {
  const picked: AuthoredPick[] = [];
  let total = 0;
  const depth = Math.max(0, ...pools.map((p) => p.length));
  for (let i = 0; i < depth; i += 1) {
    for (const pool of pools) {
      const next = pool[i];
      if (!next || picked.length >= count || total + load(next) > maxLoad) continue;
      picked.push(next);
      total += load(next);
    }
  }
  return picked;
}
