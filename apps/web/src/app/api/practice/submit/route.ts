/**
 * POST /api/practice/submit — grade current item (open → process grader); mastery/XP.
 */
import { auth } from '@clerk/nextjs/server';
import { cookies } from 'next/headers';
import {
  gradePracticeItem,
  gradePracticeNumericResponse,
  isPracticeOpenKind,
  practiceSuccessFromProcess,
  practiceXpSourceId,
  resolvePracticeNumericExpected,
  extractNumericAnswerCandidates,
  type PracticeAttemptLogEntry,
} from '@/lib/practice-arena';
import {
  getPracticeSessionForLearner,
  toPracticeSessionPublic,
  updatePracticeSession,
} from '@/lib/practice-session';
import { recordCustomQuizPractice, recordLessonAnswer } from '@/lib/neon-db';
import { awardXp } from '@/lib/learner-xp';
import { sessionDone } from '@/lib/practice-plan';
import { XP_REWARDS } from '@/lib/learner-xp-math';
import { gradeOpenItemProcess } from '@/lib/process-grader';
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/locale-storage';
import kg from '@/lib/kg-data.json';
import { loggableError } from '@/lib/loggable-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type KgConcept = { id: string; subject: string };

const kgById = Object.fromEntries((kg.concepts as KgConcept[]).map((c) => [c.id, c]));

/** Lessons read from the file instead of the database have ids such as q1. */
const isUuid = (id: string | null | undefined): id is string =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id ?? '');

/** Pull a likely final numeric key from a model/explanation string. */
function extractNumericFromModel(model: string | null | undefined): string | null {
  if (!model?.trim()) return null;
  const labeled = model.match(/(?:\*\*)?(?:Answer|תשובה)(?:\*\*)?\s*[:：]?\s*\$?([^\n$]+)/i);
  if (labeled?.[1]) {
    const t = labeled[1].replace(/\$/g, '').trim();
    if (t) return t;
  }
  const cands = extractNumericAnswerCandidates(model);
  return cands[cands.length - 1] ?? null;
}

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const sessionId = typeof body.session_id === 'string' ? body.session_id : '';
  const itemId = typeof body.item_id === 'string' ? body.item_id : '';
  if (!sessionId || !itemId) {
    return Response.json({ error: 'session_id and item_id required' }, { status: 400 });
  }

  const session = await getPracticeSessionForLearner(userId, sessionId);
  if (!session || session.status !== 'active' || !session.current_item) {
    return Response.json({ error: 'session_not_found' }, { status: 404 });
  }
  if (session.current_item.id !== itemId) {
    return Response.json({ error: 'item_mismatch' }, { status: 409 });
  }
  if (session.current_graded) {
    // Idempotent recovery: client may have timed out after the server graded.
    const item = session.current_item;
    const last = [...session.attempt_log].reverse().find((a) => a.item_id === item.id);
    return Response.json(
      {
        error: 'already_submitted',
        recovered: true,
        feedback: {
          correct: last?.correct ?? false,
          gave_up: last?.gave_up ?? false,
          grading_unavailable: last?.ungraded === true,
          process_score: last?.process_score ?? null,
          process: null,
          explanation_en: item.explanation_en || item.model_answer_en || '',
          explanation_he: item.explanation_he || item.model_answer_he || '',
          correct_answer:
            item.kind === 'numeric' || item.kind === 'short_answer' || item.kind === 'fill_blank'
              ? item.correct_answer
              : undefined,
        },
        session: toPracticeSessionPublic(session),
        goal_reached: sessionDone(session.goal_items, session.attempt_log),
      },
      { status: 200 },
    );
  }

  // No written solution is this long, and reading more only costs time.
  if (typeof body.answer === 'string') body.answer = body.answer.slice(0, 8000);
  const item = session.current_item;
  const notLearned = body.not_learned === true;
  const gaveUp = body.give_up === true || notLearned;
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value);

  let correct = false;
  let processScore: number | null = null;
  let processFeedback: Awaited<ReturnType<typeof gradeOpenItemProcess>> | null = null;
  let gradingUnavailable = false;

  // A typed answer the comparison cannot read goes to the checker, like an open one.
  const closed =
    isPracticeOpenKind(item.kind) || gaveUp ? null : gradePracticeItem(item, body.answer);

  if (gaveUp) {
    correct = false;
    processScore = 0;
  } else if (isPracticeOpenKind(item.kind) || closed?.unsure) {
    const answerText = typeof body.answer === 'string' ? body.answer : '';
    // Deterministic floor when the open item has a clear numeric key / model final.
    const numericKey = closed
      ? null
      : resolvePracticeNumericExpected(item) ||
        extractNumericFromModel(
          locale === 'he'
            ? item.model_answer_he || item.explanation_he
            : item.model_answer_en || item.explanation_en,
        );
    const numericHit = numericKey != null && gradePracticeNumericResponse(answerText, numericKey);

    processFeedback = await gradeOpenItemProcess({
      item_id: item.id,
      stem: locale === 'he' ? item.stem_he : item.stem_en,
      response: answerText,
      rubric: locale === 'he' ? item.rubric_he : item.rubric_en,
      model_answer: locale === 'he' ? item.model_answer_he : item.model_answer_en,
      concept_id: item.concept_id,
      subject: kgById[item.concept_id]?.subject ?? null,
      skill_atoms: item.skill_atoms,
      points_available: item.points_available ?? 20,
      locale,
    });
    if (processFeedback.status === 'failed') {
      // Soft-fail: still unlock solution so the learner can continue.
      gradingUnavailable = true;
      if (numericHit) {
        processScore = 0.75;
        correct = true;
        processFeedback = {
          ...processFeedback,
          status: 'graded',
          strengths:
            locale === 'he'
              ? 'התשובה הסופית נכונה (בדיקה דטרמיניסטית). הבדיקה המילולית לא הייתה זמינה.'
              : 'Final answer matches (deterministic check). Process LLM was unavailable.',
          process_score: 0.75,
          points_earned: Math.round(0.75 * (item.points_available ?? 20)),
        };
      } else {
        processScore = 0;
        correct = false;
        processFeedback = {
          ...processFeedback,
          status: 'graded',
          strengths:
            locale === 'he'
              ? 'הבדיקה האוטומטית לא הייתה זמינה כרגע.'
              : 'Automatic grading was temporarily unavailable.',
          next_fix:
            locale === 'he'
              ? 'השוו לפתרון המודל למטה והמשיכו לשאלה הבאה.'
              : 'Compare with the model solution below, then continue.',
          process_score: 0,
          points_earned: 0,
        };
      }
    } else {
      processScore = processFeedback.process_score;
      if (numericHit && processScore < 0.75) {
        processScore = 0.75;
        processFeedback = {
          ...processFeedback,
          process_score: 0.75,
          points_earned: Math.max(
            processFeedback.points_earned,
            Math.round(0.75 * processFeedback.points_available),
          ),
          strengths:
            (processFeedback.strengths ? `${processFeedback.strengths} ` : '') +
            (locale === 'he'
              ? '(התשובה הסופית תואמת את המפתח.)'
              : '(Final answer matches the key.)'),
        };
      }
      correct = practiceSuccessFromProcess(processScore);
    }
  } else {
    correct = closed?.correct === true;
    processScore = correct ? 1 : 0;
  }

  // Not taught yet, or the checker was down and the final answer could not be matched.
  const ungraded = notLearned || (gradingUnavailable && !correct);

  try {
    if (ungraded) {
      // Not evidence that the learner is weak here, so mastery stays as it was.
    } else if (isUuid(item.lesson_id) && isUuid(item.question_id)) {
      await recordLessonAnswer({
        learnerId: userId,
        lessonId: item.lesson_id,
        questionId: item.question_id,
        conceptId: item.concept_id,
        correct,
        skillAtoms: item.skill_atoms,
      });
    } else {
      await recordCustomQuizPractice({
        learnerId: userId,
        conceptId: item.concept_id,
        correct,
        skillAtoms: item.skill_atoms,
      });
    }
  } catch (err) {
    // Mastery must not block feedback / progression.
    console.warn('[practice/submit] mastery update failed (continuing)', loggableError(err));
  }

  if (correct) {
    void awardXp({
      learnerId: userId,
      amount: XP_REWARDS.correct_answer,
      reason: 'correct_answer',
      sourceId: practiceXpSourceId(sessionId, itemId),
    }).catch(() => undefined);
  }

  const logEntry: PracticeAttemptLogEntry = {
    item_id: item.id,
    concept_id: item.concept_id,
    kind: item.kind,
    difficulty: item.difficulty,
    correct,
    process_score: ungraded ? null : processScore,
    gave_up: gaveUp,
    stem_en: item.stem_en.slice(0, 240),
    stem_he: item.stem_he.slice(0, 240),
    question_id: item.question_id ?? null,
    hints_used: session.hint_step,
    ...(item.example_open ? { example_shown: true } : {}),
    at: new Date().toISOString(),
    ...(ungraded ? { ungraded: true } : {}),
    ...(notLearned ? { not_learned: true } : {}),
    ...(item.step ? { step: item.step } : {}),
  };

  const recent = ungraded ? session.recent_correct : [...session.recent_correct, correct].slice(-8);
  const attempted = session.attempted + 1;
  const correctCount = session.correct_count + (correct ? 1 : 0);
  const attempt_log = [...session.attempt_log, logEntry];

  const feedback = {
    correct,
    gave_up: gaveUp,
    grading_unavailable: gradingUnavailable,
    process_score: ungraded ? null : processScore,
    process: processFeedback
      ? {
          strengths: processFeedback.strengths,
          steps_present: processFeedback.steps_present,
          steps_skipped: processFeedback.steps_skipped,
          logic: processFeedback.logic,
          next_fix: processFeedback.next_fix,
          points_earned: processFeedback.points_earned,
          points_available: processFeedback.points_available,
        }
      : null,
    explanation_en: item.explanation_en || item.model_answer_en || '',
    explanation_he: item.explanation_he || item.model_answer_he || '',
    correct_answer:
      item.kind === 'numeric' || item.kind === 'short_answer' || item.kind === 'fill_blank'
        ? (resolvePracticeNumericExpected(item) ?? item.correct_answer)
        : undefined,
  };

  const nextSession = await updatePracticeSession(
    userId,
    sessionId,
    {
      attempted,
      correct_count: correctCount,
      recent_correct: recent,
      attempt_log,
      hint_step: 3,
      current_graded: true,
      status: 'active',
    },
    session.version,
  );
  if (!nextSession) {
    return Response.json({ error: 'session_conflict' }, { status: 409 });
  }

  return Response.json({
    feedback,
    session: toPracticeSessionPublic(nextSession),
    goal_reached: sessionDone(session.goal_items, attempt_log),
  });
}
