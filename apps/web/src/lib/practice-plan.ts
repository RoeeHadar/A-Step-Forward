/**
 * Chooses what a student practises: which topic and why, the order of the
 * questions, and each question's level. Pure; `practice-queue.ts` reads the rows.
 */
import {
  isPracticeArenaKind,
  practiceItemFingerprint,
  practiceQuestionIdLooksBoilerplate,
  stemLooksLanguageMixed,
  stemLooksVagueOrMeta,
  type PracticeDifficulty,
} from '@/lib/practice-arena';
import { getAcceptedAnswers, resolveCorrectBool } from '@/lib/answer-normalize';
import { compareMath } from '@/lib/math-equal';
import type {
  ConceptPicture,
  LearningStyle,
  Standing,
  StudentPicture,
} from '@/lib/student-picture';

export interface Bilingual {
  en: string;
  he: string;
}

export const PRACTICE_STEPS = ['warmup', 'example', 'focus', 'alone', 'review', 'exam'] as const;
export type PracticeStep = (typeof PRACTICE_STEPS)[number] | 'repair' | 'check';

export const STEP_NAMES: Record<PracticeStep, Bilingual> = {
  warmup: { he: 'חימום', en: 'Warm-up' },
  example: { he: 'דוגמה ושאלה', en: 'Example, then you' },
  focus: { he: 'צעד קדימה', en: 'A step up' },
  alone: { he: 'לבד', en: 'On your own' },
  review: { he: 'עם נושא ישן', en: 'An older topic' },
  exam: { he: 'שאלת מבחן', en: 'Exam question' },
  repair: { he: 'עוד אחת קצרה', en: 'One more, a short one' },
  check: { he: 'היכרות', en: 'Getting to know you' },
};

const SHORT = 3;
const NORMAL = 6;
const LONG = 8;
export const CHECK_ITEMS = 4;

export function stepsFor(items: number): PracticeStep[] {
  if (items <= SHORT) return ['warmup', 'focus', 'alone'];
  if (items < LONG) return [...PRACTICE_STEPS];
  return ['warmup', 'example', 'focus', 'alone', 'alone', 'review', 'alone', 'exam'];
}

export interface PracticeOffer {
  kind: 'main' | 'short' | 'review' | 'other';
  conceptId: string;
  name: Bilingual;
  items: number;
  minutes: number;
  reason: Bilingual;
  /** The practice counts for this task of the teacher. */
  taskId?: string;
}

const DAY_MS = 86_400_000;
const MINUTES_PER_ITEM = 10 / 3;
export const minutesFor = (items: number) => Math.round((items * MINUTES_PER_ITEM) / 5) * 5;
const daysSince = (iso: string | null, now: Date) =>
  iso ? Math.floor((now.getTime() - Date.parse(iso)) / DAY_MS) : null;
const nameOf = (c: ConceptPicture): Bilingual => ({
  en: c.nameEn,
  he: c.nameHe ?? c.nameEn,
});

/** Says what was measured, and says so when it is only a guess. */
function reasonFor(c: ConceptPicture, thisWeek: boolean, now: Date): Bilingual {
  const total = c.recent.length;
  const right = c.recent.filter(Boolean).length;
  const wrong = total - right;
  const days = daysSince(c.lastAnswerAt, now);
  if (c.standing === 'unknown') {
    if (c.answers > 0) {
      return {
        he: 'יש כאן תשובות משיעורים, אבל הן עוד לא מספרות מספיק. כמה שאלות יבהירו איפה זה עומד.',
        en: 'There are answers from lessons here, but they do not say enough yet. A few questions will.',
      };
    }
    return thisWeek
      ? {
          he: 'זה נושא של השבוע, ועוד אין עליו תשובות. נתחיל בקל, ויש גם דוגמה פתורה.',
          en: 'This is one of this week’s topics, with no answers yet. It starts easy, and there is a worked example.',
        }
      : {
          he: 'זה הנושא הבא במסלול, ועוד אין עליו תשובות. נתחיל בקל, ויש גם דוגמה פתורה.',
          en: 'This is the next topic on your track, with no answers yet. It starts easy, and there is a worked example.',
        };
  }
  if (c.reviewDue && days != null && total > 0 && total < 3) {
    return {
      he: `ההתחלה כאן הייתה טובה, אבל עברו ${days} ימים. כדאי לבדוק מה נשאר.`,
      en: `A good start here, but it has been ${days} days. Worth checking what stayed.`,
    };
  }
  if (c.reviewDue && days != null) {
    return {
      he: `זה הלך טוב, ולא תורגל כבר ${days} ימים. חזרה עכשיו עוזרת לא לשכוח.`,
      en: `This went well, and it has been ${days} days. Going over it now helps it stick.`,
    };
  }
  if (total === 0) {
    return c.standing === 'weak'
      ? {
          he: 'לפי התשובות בשיעורים כדאי לחזור על זה. זו הערכה, והתרגול יבדוק אותה.',
          en: 'Your lesson answers suggest going over this. That is a guess, and practice will check it.',
        }
      : {
          he: 'לפי התשובות בשיעורים זה הולך לא רע. התרגול יבדוק את זה.',
          en: 'Your lesson answers suggest this is going fairly well. Practice will check.',
        };
  }
  if (total < 3) {
    return wrong > 0
      ? {
          he: 'הייתה כאן טעות לאחרונה. עוד מוקדם לדעת אם זה נושא לחיזוק, ולכן נבדוק.',
          en: 'There was a recent mistake here. It is too early to call it a weak spot, so let’s check.',
        }
      : {
          he: 'ההתחלה כאן טובה. עוד כמה שאלות יראו אם זה כבר יציב.',
          en: 'A good start here. A few more questions will show whether it is steady.',
        };
  }
  if (c.standing === 'weak') {
    return {
      he: `ב-${wrong} מתוך ${total} התשובות האחרונות הייתה כאן טעות. נתחיל בקל ונעלה בהדרגה.`,
      en: `${wrong} of your last ${total} answers here were wrong. It starts easy and builds up.`,
    };
  }
  return {
    he: `${right} מתוך ${total} התשובות האחרונות כאן נכונות. ${c.standing === 'strong' ? 'אפשר לעלות ברמה.' : 'כמעט שם.'}`,
    en: `${right} of your last ${total} answers here were right. ${c.standing === 'strong' ? 'Time for harder ones.' : 'Nearly there.'}`,
  };
}

/** Topics in the order they are worth practising now. */
export function rankTopics(p: StudentPicture): ConceptPicture[] {
  const week = new Set(p.thisWeek);
  const known = p.concepts.map((c) => c.standing === 'strong' || c.standing === 'growing');
  const furthest = known.lastIndexOf(true);
  const next =
    p.concepts.find((c, i) => i > furthest && c.standing === 'unknown') ??
    p.concepts.find((c) => c.standing === 'unknown');
  const group = (c: ConceptPicture): number => {
    const inWeek = week.has(c.conceptId);
    if (c.standing === 'weak') return (inWeek ? 0 : 2) + (c.evidence === 'solid' ? 0 : 1);
    if (inWeek && c.standing !== 'strong') return 4;
    if (c.reviewDue) return 5;
    if (c.standing === 'growing') return 6;
    if (c === next) return 7;
    // Topics not reached yet are not offered at all.
    return c.standing === 'strong' ? 8 : 9;
  };
  const at = (c: ConceptPicture) => Date.parse(c.lastAnswerAt ?? '') || 0;
  return p.concepts
    .map((c, i) => ({ c, i, g: group(c) }))
    .filter((x) => x.g < 9)
    .sort((a, b) => {
      if (a.g !== b.g) return a.g - b.g;
      // Weak: the latest mistakes first. Review: the longest ago first.
      if (a.g < 4) return at(b.c) - at(a.c) || a.i - b.i;
      if (a.g === 5 || a.g === 8) return at(a.c) - at(b.c) || a.i - b.i;
      return a.i - b.i;
    })
    .map((x) => x.c);
}

/**
 * An older topic that went well, for a review or to mix into a session. The most
 * advanced one first: practising it also goes over the basics under it.
 */
export function reviewTopic(p: StudentPicture, exceptId: string): ConceptPicture | null {
  const fits = p.concepts.filter(
    (c) =>
      c.conceptId !== exceptId &&
      (c.standing === 'strong' || c.standing === 'growing') &&
      // The page says it went well, so a guess from a few answers is not enough.
      c.evidence === 'solid' &&
      c.lastAnswerAt,
  );
  return fits.findLast((c) => c.reviewDue) ?? fits.at(-1) ?? null;
}

/** One session, and up to three others. Never a list of the whole curriculum. */
export function practiceOffers(
  p: StudentPicture,
  now: Date = new Date(),
): { main: PracticeOffer; others: PracticeOffer[] } | null {
  const ranked = rankTopics(p);
  const main = ranked[0];
  if (!main) return null;
  const week = new Set(p.thisWeek);
  const minutes = p.howTheyLearn.attentionMinutes;
  const items = minutes != null && minutes >= 45 ? LONG : NORMAL;
  const offer = (
    kind: PracticeOffer['kind'],
    c: ConceptPicture,
    n: number,
    reason = reasonFor(c, week.has(c.conceptId), now),
  ): PracticeOffer => ({
    kind,
    conceptId: c.conceptId,
    name: nameOf(c),
    items: n,
    minutes: minutesFor(n),
    reason,
  });

  const others = [
    offer('short', main, SHORT, {
      he: 'אותו נושא, רק שלוש שאלות.',
      en: 'The same topic, just three questions.',
    }),
  ];
  const review = reviewTopic(p, main.conceptId);
  if (review) others.push(offer('review', review, SHORT));
  const other = ranked.find((c) => c !== main && c !== review);
  if (other) others.push(offer('other', other, items));
  return { main: offer('main', main, items), others };
}

/** A session on a topic the student arrived with, from a lesson or the weekly plan. */
export function offerFor(
  p: StudentPicture,
  conceptId: string,
  name: Bilingual,
  now: Date = new Date(),
): PracticeOffer {
  const c = p.concepts.find((x) => x.conceptId === conceptId);
  return {
    kind: 'main',
    conceptId,
    name,
    items: NORMAL,
    minutes: minutesFor(NORMAL),
    reason:
      c && c.answers > 0
        ? reasonFor(c, p.thisWeek.includes(conceptId), now)
        : {
            he: 'זה הנושא שממנו הגעת. נתחיל בקל, ויש גם דוגמה פתורה.',
            en: 'This is the topic you came from. It starts easy, and there is a worked example.',
          },
  };
}

/** One line on where a topic stands. Few answers are never called weak or strong. */
export function topicStatus(c: ConceptPicture): Bilingual {
  if (c.standing !== 'unknown' && c.evidence !== 'solid') {
    return { he: 'עוד מוקדם לדעת', en: 'Too early to tell' };
  }
  if (c.reviewDue)
    return {
      he: 'הלך טוב. כדאי לחזור על זה בקרוב',
      en: 'Went well. Worth going over soon',
    };
  switch (c.standing) {
    case 'strong':
      return { he: 'הולך טוב', en: 'Going well' };
    case 'growing':
      return {
        he: 'מתקדם, עוד קצת תרגול',
        en: 'Getting there, a little more practice',
      };
    case 'weak':
      return { he: 'כאן כדאי להשקיע עכשיו', en: 'Worth your time now' };
    default:
      return { he: 'עוד מוקדם לדעת', en: 'Too early to tell' };
  }
}

const LEVELS: PracticeDifficulty[] = ['easy', 'medium', 'hard'];
const START: Record<Standing, Record<PracticeStep, PracticeDifficulty>> = {
  weak: {
    warmup: 'easy',
    example: 'easy',
    focus: 'medium',
    alone: 'medium',
    review: 'medium',
    exam: 'medium',
    repair: 'easy',
    check: 'medium',
  },
  growing: {
    warmup: 'easy',
    example: 'medium',
    focus: 'medium',
    alone: 'hard',
    review: 'medium',
    exam: 'hard',
    repair: 'easy',
    check: 'medium',
  },
  strong: {
    warmup: 'medium',
    example: 'medium',
    focus: 'hard',
    alone: 'hard',
    review: 'medium',
    exam: 'hard',
    repair: 'medium',
    check: 'medium',
  },
  unknown: {
    warmup: 'easy',
    example: 'easy',
    focus: 'medium',
    alone: 'medium',
    review: 'medium',
    exam: 'medium',
    repair: 'easy',
    check: 'medium',
  },
};

/** From here on, out of 10, they told us that maths makes them anxious. */
const HIGH_ANXIETY = 7;

/**
 * The planned level, one lower after two misses in a row (after one, for a
 * student who said they are anxious) and one higher after three hits.
 */
export function levelFor(
  step: PracticeStep,
  standing: Standing,
  recentCorrect: boolean[],
  anxiety: number | null = null,
): PracticeDifficulty {
  const planned = LEVELS.indexOf(START[standing][step]);
  const enough = (anxiety ?? 0) >= HIGH_ANXIETY ? 1 : 2;
  const misses = recentCorrect.slice(-enough);
  const three = recentCorrect.slice(-3);
  const shift =
    misses.length === enough && !misses.some(Boolean)
      ? -1
      : three.length === 3 && three.every(Boolean)
        ? 1
        : 0;
  return LEVELS[Math.min(2, Math.max(0, planned + shift))]!;
}

/**
 * When the solved example is open on the page. Otherwise it waits behind the
 * hint button. What they said at sign-up is only the start: after a mistake
 * someone who likes to try first sees it too, and after two right answers
 * someone who likes examples first gets to try alone.
 */
export function showsExample(
  step: PracticeStep,
  style: LearningStyle | null,
  recentCorrect: boolean[],
): boolean {
  if (step === 'example') return style !== 'practice_first' || recentCorrect.at(-1) === false;
  const two = recentCorrect.slice(-2);
  return step === 'focus' && style === 'theory_first' && !(two.length === 2 && two.every(Boolean));
}

export interface LoggedAnswer {
  concept_id: string;
  correct: boolean;
  ungraded?: boolean;
  step?: PracticeStep;
}

/** A repair is extra: it takes no place from the planned questions. */
export const plannedCount = (log: Array<{ step?: PracticeStep }>) =>
  log.filter((a) => a.step !== 'repair').length;

export const sessionDone = (items: number, log: Array<{ step?: PracticeStep }>) =>
  plannedCount(log) >= items;

/**
 * After a mistake comes a short question on the same thing, then the plan goes
 * on. One for every three planned questions at most, so a hard day stays short.
 */
export function nextStep(items: number, log: LoggedAnswer[]): PracticeStep {
  const last = log.at(-1);
  const repairs = log.length - plannedCount(log);
  if (
    last &&
    !last.correct &&
    !last.ungraded &&
    last.step !== 'repair' &&
    repairs < Math.floor(items / 3) &&
    !sessionDone(items, log)
  ) {
    return 'repair';
  }
  const steps = stepsFor(items);
  return steps[Math.min(plannedCount(log), steps.length - 1)]!;
}

/**
 * A new student's four questions search along the track, foundations first: a
 * right answer moves further, a wrong one or "not learned yet" moves back.
 */
export function checkTopic(scope: string[], log: LoggedAnswer[]): string | null {
  const asked = new Set(log.map((a) => a.concept_id));
  let low = 0;
  let high = scope.length - 1;
  let at = Math.floor(scope.length * 0.4);
  for (const a of log) {
    const i = scope.indexOf(a.concept_id);
    if (i < 0) continue;
    if (a.correct) low = Math.max(low, i + 1);
    else high = Math.min(high, i - 1);
    at = Math.floor((low + high) / 2);
  }
  const free = (id: string | undefined) => id !== undefined && !asked.has(id);
  if (free(scope[at])) return scope[at]!;
  return scope.slice(low).find(free) ?? scope.find(free) ?? null;
}

/** What the picker needs from a lesson question. */
export interface BankQuestion {
  id: string;
  lesson_id: string;
  kind: string;
  difficulty: PracticeDifficulty;
  stem_en: string;
  stem_he: string;
  options_en: string[] | null;
  options_he: string[] | null;
  correct_index: number | null;
  correct_answer: string | null;
  answer_payload: Record<string, unknown> | null;
  explanation_en: string;
  explanation_he: string;
  skill_atoms: string[];
  points_level_min?: string | null;
}

const SCHOOL = ['3pt', '4pt', '5pt'];

/** Some lessons number their questions q1, q2, so the id alone names many questions. */
export const questionKey = (q: { id: string; lesson_id: string }) =>
  /^q\d+$/.test(q.id) ? `${q.lesson_id}/${q.id}` : q.id;

/** By its text: every lesson refresh gives the stored questions new ids. */
export const stemKey = (q: { stem_en: string; stem_he: string }) =>
  practiceItemFingerprint({ conceptId: '', stemEn: q.stem_en, stemHe: q.stem_he });

const askedIn = (asked: ReadonlySet<string>, q: BankQuestion) =>
  asked.has(stemKey(q)) || asked.has(questionKey(q));

export function fitsLevel(min: string | null | undefined, pointsGroup: string | null): boolean {
  if (!min || min === 'hs_physics') return true;
  const own = SCHOOL.indexOf(pointsGroup ?? '');
  const need = SCHOOL.indexOf(min);
  // Every other name ("uni", "university", "course") is above school.
  if (need < 0) return own < 0 && pointsGroup !== 'hs_physics';
  return own < 0 || need <= own;
}

/**
 * Some topics of a track only have questions marked one level up, such as the
 * first lesson on derivatives for 4 units. A school student never gets
 * university questions.
 */
export function levelsToTry(pointsGroup: string | null): Array<string | null> {
  const up: Record<string, string> = { '3pt': '4pt', '4pt': '5pt' };
  const next = up[pointsGroup ?? ''];
  return next ? [pointsGroup, next] : [pointsGroup];
}

/** Questions about the lesson, study habits or the name of a symbol are not practice. */
const NOT_MATHS =
  /שהשיעור|המפתח המקובל|הרגל|במשפט (?:אחד|קצר)|the lesson|accepted key|in one sentence|exam habit/i;

/** Lesson questions carry no pictures, so "given a sketch" cannot be answered. */
const NEEDS_DRAWING = /^\s*(?:נתון|נתונה|לפניכם) (?:שרטוט|סרטוט|איור|תרשים)/;

export function usableForPractice(q: BankQuestion, pointsGroup: string | null): boolean {
  if (!isPracticeArenaKind(q.kind) || !fitsLevel(q.points_level_min, pointsGroup)) return false;
  if (!q.stem_en || !q.stem_he || !q.explanation_en || !q.explanation_he) return false;
  if (practiceQuestionIdLooksBoilerplate(q.id)) return false;
  for (const stem of [q.stem_en, q.stem_he]) {
    if (stemLooksLanguageMixed(stem) || stemLooksVagueOrMeta(stem) || NOT_MATHS.test(stem)) {
      return false;
    }
  }
  if (!/[$\d]/.test(q.stem_he) || NEEDS_DRAWING.test(q.stem_he)) return false;
  const payload = q.answer_payload ?? {};
  switch (q.kind) {
    case 'mcq':
      return (
        q.correct_index != null &&
        (q.options_he?.length ?? 0) > 1 &&
        q.options_he?.length === q.options_en?.length
      );
    case 'true_false':
      return resolveCorrectBool(payload, q) != null;
    case 'numeric':
      return q.correct_answer != null || payload.value != null;
    case 'open':
      return true;
    default: {
      // Typing the exact word the author had in mind is a guessing game.
      const accepted = getAcceptedAnswers(
        payload.acceptable_answers as string[] | undefined,
        q.correct_answer,
      );
      return accepted.some((a) => compareMath(a, a) === 'equal');
    }
  }
}

const QUICK = ['mcq', 'true_false', 'numeric', 'fill_blank', 'short_answer'];
/** Checked at once. Full written solutions need the AI checker, whose free limit is small. */
const WRITTEN = ['numeric', 'short_answer'];
const KINDS: Record<PracticeStep, string[]> = {
  warmup: QUICK,
  example: WRITTEN,
  focus: WRITTEN,
  alone: WRITTEN,
  review: QUICK,
  exam: ['open'],
  repair: QUICK,
  // Four short questions, checked at once, without the AI checker.
  check: ['mcq', 'numeric'],
};

/** Best fit first: the skill that was missed, then the level, then the kind of question. */
export function pickQuestion<Q extends BankQuestion>(
  questions: Q[],
  want: {
    step: PracticeStep;
    difficulty: PracticeDifficulty;
    pointsGroup: string | null;
    /** Skills of the question that was missed. */
    skills?: string[];
    /** Keys of what was asked in this session: never again today. */
    askedNow: ReadonlySet<string>;
    /** Asked before, or in a recent test: only when nothing new is left. */
    askedBefore: ReadonlySet<string>;
  },
  random: () => number = Math.random,
): Q | null {
  const level = LEVELS.indexOf(want.difficulty);
  const skills = new Set(want.skills ?? []);
  const scored = questions
    .filter((q) => usableForPractice(q, want.pointsGroup) && !askedIn(want.askedNow, q))
    .map((q) => ({
      q,
      score:
        (askedIn(want.askedBefore, q) ? 0 : 100) +
        (q.skill_atoms?.some((a) => skills.has(a)) ? 20 : 0) -
        6 * Math.abs(LEVELS.indexOf(q.difficulty) - level) +
        (KINDS[want.step].includes(q.kind) ? 5 : 0) -
        // Not even for the missed skill: a repair is one quick question.
        (q.kind === 'open' && want.step !== 'exam' ? 30 : 0),
    }));
  if (scored.length === 0) return null;
  const best = Math.max(...scored.map((s) => s.score));
  const top = scored.filter((s) => s.score === best);
  return top[Math.floor(random() * top.length)]!.q;
}
