/**
 * Finds the next practice question for a student (ADR-0013 v3). What to ask is
 * decided in `practice-plan.ts`; this file reads the lessons and seals the item.
 */
import 'server-only';
import { getAcceptedAnswers, resolveCorrectBool } from '@/lib/answer-normalize';
import { resolveVariantLessonId } from '@/lib/lesson-concept-resolve';
import {
  fetchLessonByConceptId,
  type LessonSection,
  type LessonWithQuestions,
} from '@/lib/neon-db';
import {
  normalizeStemForFingerprint,
  PRACTICE_MAX_GENERATED_PER_SESSION,
  type PracticeDifficulty,
  type PracticeItemSealed,
  type WorkedExample,
} from '@/lib/practice-arena';
import { buildPracticeDrillItem } from '@/lib/practice-drill-builder';
import { hintsForQuestion } from '@/lib/practice-hints';
import {
  checkTopic,
  fitsLevel,
  levelFor,
  levelsToTry,
  nextStep,
  pickQuestion,
  practiceOffers,
  reviewTopic,
  showsExample,
  stemKey,
  usableForPractice,
  type BankQuestion,
  type PracticeOffer,
  type PracticeStep,
} from '@/lib/practice-plan';
import {
  listPracticeFingerprintsSeen,
  listPracticeSessionsForLearner,
  markPracticeFingerprintSeen,
  updatePracticeSession,
  type PracticeSessionRow,
} from '@/lib/practice-session';
import { listRecentTestSourceQuestionIds } from '@/lib/practice-test-overlap';
import { topicNames, type StudentPicture } from '@/lib/student-picture';
import { loadStudentPicture } from '@/lib/student-picture-load';

const LEVELS = ['easy', 'medium', 'hard'];

interface Bank {
  lessons: LessonWithQuestions[];
  questions: BankQuestion[];
}

/** The lesson for the student's units first, then the general one. */
async function loadBank(conceptId: string, pointsGroup: string | null): Promise<Bank> {
  const ids = [...new Set([resolveVariantLessonId(conceptId, pointsGroup), conceptId])];
  const lessons = (
    await Promise.all(ids.map((id) => fetchLessonByConceptId(id).catch(() => null)))
  ).filter((l): l is LessonWithQuestions => l != null);
  // The two lessons share some questions under different ids.
  const byStem = new Map<string, BankQuestion>();
  for (const q of lessons.flatMap((l) => l.questions as unknown as BankQuestion[])) {
    const stem = normalizeStemForFingerprint(`${q.stem_en} ${q.stem_he}`);
    if (!byStem.has(stem)) byStem.set(stem, q);
  }
  return { lessons, questions: [...byStem.values()] };
}

const enoughFor = (bank: Bank, pointsGroup: string | null, items: number) =>
  levelsToTry(pointsGroup).some(
    (level) => bank.questions.filter((q) => usableForPractice(q, level)).length >= items,
  );

/** Whether a teacher can ask for this many questions on a topic at this level. */
export async function topicHasPractice(
  conceptId: string,
  pointsGroup: string | null,
  items: number,
): Promise<boolean> {
  return enoughFor(await loadBank(conceptId, pointsGroup), pointsGroup, items);
}

/** What the practice page shows. Topics without enough questions are left out. */
export async function loadPracticeHome(learnerId: string): Promise<{
  picture: StudentPicture;
  /** A new student who has not had the four first questions yet. */
  needsCheck: boolean;
  offers: { main: PracticeOffer; others: PracticeOffer[] } | null;
}> {
  const picture = await loadStudentPicture(learnerId);
  if (picture.isNew && picture.scope.length > 0) {
    // "Not learned yet" four times leaves them new, but asking again would teach nothing.
    const past = await listPracticeSessionsForLearner(learnerId, 10);
    if (!past.some((s) => s.queue_mode === 'check' && s.attempted > 0)) {
      return { picture, needsCheck: true, offers: null };
    }
  }
  let concepts = picture.concepts;
  for (let i = 0; i < 4; i++) {
    const offers = practiceOffers({ ...picture, concepts });
    if (!offers) return { picture, needsCheck: false, offers };
    const wanted = [offers.main, ...offers.others];
    const ids = [...new Set(wanted.map((o) => o.conceptId))];
    const banks = await Promise.all(ids.map((id) => loadBank(id, picture.pointsGroup)));
    const thin = new Set(ids.filter((_, k) => !enoughFor(banks[k]!, picture.pointsGroup, 6)));
    if (thin.size === 0) return { picture, needsCheck: false, offers };
    concepts = concepts.filter((c) => !thin.has(c.conceptId));
  }
  return {
    picture,
    needsCheck: false,
    offers: practiceOffers({ ...picture, concepts }),
  };
}

export function exampleFrom(
  bank: Pick<Bank, 'lessons'>,
  pointsGroup: string | null,
  difficulty: PracticeDifficulty,
  turn: number,
): WorkedExample | null {
  // The lesson for the student's units comes first. The general one may be a university lesson.
  const all =
    bank.lessons
      .map((l) =>
        (Array.isArray(l.lesson.sections) ? l.lesson.sections : []).filter(
          (s: LessonSection) =>
            s.kind === 'worked_example' &&
            s.body_he_md &&
            s.body_en_md &&
            fitsLevel(s.level_min, pointsGroup),
        ),
      )
      .find((examples) => examples.length > 0) ?? [];
  if (all.length === 0) return null;
  const distance = (s: LessonSection) =>
    Math.abs(LEVELS.indexOf(s.difficulty ?? 'medium') - LEVELS.indexOf(difficulty));
  const nearest = Math.min(...all.map(distance));
  const fitting = all.filter((s) => distance(s) === nearest);
  const s = fitting[turn % fitting.length]!;
  return { en: s.body_en_md, he: s.body_he_md };
}

function seal(
  q: BankQuestion,
  conceptId: string,
  step: PracticeStep,
  example: WorkedExample | null,
  exampleOpen: boolean,
): PracticeItemSealed {
  const payload = (q.answer_payload ?? {}) as Record<string, unknown>;
  const accepted = getAcceptedAnswers(
    payload.acceptable_answers as string[] | undefined,
    q.correct_answer,
  );
  const value = payload.value as number | string | undefined;
  const right = q.correct_index;
  const answers =
    q.kind === 'mcq'
      ? [q.options_en?.[right!], q.options_he?.[right!]]
      : q.kind === 'numeric'
        ? [q.correct_answer, value == null ? null : String(value)]
        : accepted;
  const rubric = (lang: 'en' | 'he') =>
    ((q as { rubric_en?: string; rubric_he?: string })[`rubric_${lang}`] ??
      (payload[`rubric_${lang}`] as string | undefined)) ||
    q[`explanation_${lang}`];
  return {
    id: crypto.randomUUID(),
    source: 'authored',
    lesson_id: q.lesson_id,
    question_id: q.id,
    fingerprint: stemKey(q),
    kind: q.kind as PracticeItemSealed['kind'],
    difficulty: q.difficulty,
    concept_id: conceptId,
    concept_name: topicNames(conceptId),
    step,
    skill_atoms: Array.isArray(q.skill_atoms) ? q.skill_atoms : [],
    stem_en: q.stem_en,
    stem_he: q.stem_he,
    options_en: q.kind === 'mcq' ? q.options_en : null,
    options_he: q.kind === 'mcq' ? q.options_he : null,
    correct_index: right,
    correct_answer: q.correct_answer,
    answer_payload: {
      correct_bool: resolveCorrectBool(payload, q) ?? undefined,
      acceptable_answers: accepted,
      case_sensitive: payload.case_sensitive === true,
      value,
    },
    explanation_en: q.explanation_en,
    explanation_he: q.explanation_he,
    rubric_en: rubric('en'),
    rubric_he: rubric('he'),
    model_answer_en: q.explanation_en,
    model_answer_he: q.explanation_he,
    points_available: q.kind === 'open' ? 20 : 5,
    hints: hintsForQuestion({
      explanationEn: q.explanation_en,
      explanationHe: q.explanation_he,
      answers: answers.filter((a): a is string => !!a),
      kind: q.kind,
    }),
    example,
    example_open: exampleOpen && example != null,
  };
}

/** The next question of a session, or null when nothing is left to ask. */
export async function nextPracticeItem(
  learnerId: string,
  session: PracticeSessionRow,
): Promise<PracticeItemSealed | null> {
  const [picture, seen, inTests] = await Promise.all([
    loadStudentPicture(learnerId),
    listPracticeFingerprintsSeen(learnerId),
    listRecentTestSourceQuestionIds(learnerId),
  ]);
  const group = picture.pointsGroup;
  const log = session.attempt_log;
  const askedNow = new Set(session.seen_ids);
  const askedBefore = new Set([
    ...inTests,
    // Older rows hold the question's id, newer ones its text.
    ...[...seen].map((f) => f.replace(/^q:/, '')),
  ]);
  const standingOf = (id: string) =>
    picture.concepts.find((c) => c.conceptId === id)?.standing ?? 'unknown';

  const ask = async (step: PracticeStep, conceptId: string, skills?: string[]) => {
    const bank = await loadBank(conceptId, group);
    const { anxiety, style } = picture.howTheyLearn;
    const difficulty = levelFor(step, standingOf(conceptId), session.recent_correct, anxiety);
    for (const pointsGroup of levelsToTry(group)) {
      const want = {
        step,
        difficulty,
        pointsGroup,
        skills,
        askedNow,
        askedBefore,
      };
      const q = pickQuestion(bank.questions, want);
      if (!q) continue;
      const example = step === 'check' ? null : exampleFrom(bank, group, q.difficulty, log.length);
      return seal(q, conceptId, step, example, showsExample(step, style, session.recent_correct));
    }
    return null;
  };

  if (session.queue_mode === 'check') {
    let scope = picture.scope;
    for (let i = 0; i < 6; i++) {
      const conceptId = checkTopic(scope, log);
      if (!conceptId) return null;
      const item = await ask('check', conceptId);
      if (item) return item;
      scope = scope.filter((id) => id !== conceptId);
    }
    return null;
  }

  const main = session.concept_filter ?? session.focus_concept_id;
  if (!main) return null;
  let step = nextStep(session.goal_items, log);
  if (step === 'repair') {
    const missed = session.current_item;
    const item = await ask(step, missed?.concept_id ?? main, missed?.skill_atoms);
    if (item) return item;
    step = 'focus';
  }
  if (step === 'review') {
    const older = reviewTopic(picture, main);
    const item = older && (await ask(step, older.conceptId));
    if (item) return item;
    step = 'alone';
  }
  const item = await ask(step, main);
  if (item) return item;

  // Nothing written is left for this topic: ask the AI for one, within its limit.
  if (session.generated_count >= PRACTICE_MAX_GENERATED_PER_SESSION) return null;
  const generated = await buildPracticeDrillItem({
    conceptId: main,
    difficulty: levelFor(
      step,
      standingOf(main),
      session.recent_correct,
      picture.howTheyLearn.anxiety,
    ),
    learnerId,
    count: 1,
  });
  return generated && !seen.has(generated.fingerprint)
    ? { ...generated, step, concept_name: topicNames(main) }
    : null;
}

/** Finds the next question and puts it in the session. */
export async function servePracticeItem(
  learnerId: string,
  session: PracticeSessionRow,
): Promise<PracticeSessionRow | 'nothing_left' | 'conflict'> {
  const item = await nextPracticeItem(learnerId, session);
  if (!item) return 'nothing_left';
  const updated = await updatePracticeSession(
    learnerId,
    session.id,
    {
      current_item: item,
      hint_step: 0,
      current_graded: false,
      focus_concept_id: item.concept_id,
      seen_ids: [...session.seen_ids, item.fingerprint],
      generated_count: session.generated_count + (item.source === 'generated' ? 1 : 0),
    },
    session.version,
  );
  if (!updated) return 'conflict';
  // Only after the student really got it.
  await markPracticeFingerprintSeen({
    learnerId,
    fingerprint: item.fingerprint,
    conceptId: item.concept_id,
  });
  return updated;
}
