/**
 * Reads the rows behind `buildStudentPicture`. Each read fails on its own: a
 * missing table leaves that part empty, so the picture says less, never wrong.
 */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { currentActiveWeek } from '@/lib/exam-prep';
import { getMockExamById } from '@/lib/mock-exam-catalog';
import examTopics from '@/lib/mock-exam-topics.json';
import { logger } from '@/lib/logger';
import { loggableError } from '@/lib/loggable-error';
import {
  getCurrentPlan,
  getLearnerProfile,
  type LearnerProfileRow,
  type LearningPlan,
} from '@/lib/neon-db';
import type { PracticeAttemptLogEntry } from '@/lib/practice-arena';
import {
  buildStudentPicture,
  type AnswerRecord,
  type MasteryRecord,
  type StudentPicture,
} from '@/lib/student-picture';

neonConfig.fetchConnectionCache = true;
const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

const PRACTICE_SESSIONS = 20;
const TESTS = 10;
/** Same bar as practice: an open answer counts as right from here. */
const RIGHT_FROM = 0.6;

export interface PracticeRow {
  attempt_log: PracticeAttemptLogEntry[] | null;
  at: string;
}

export interface TestRow {
  kind?: string;
  quiz_id?: string | null;
  questions: Array<{ id: string; topic: string }> | null;
  answers?: Array<{ item_id: string; chosen: string }> | null;
  item_scores: Record<string, number> | null;
  at: string;
}

export function answersFromPractice(rows: PracticeRow[]): AnswerRecord[] {
  return rows.flatMap((row) => {
    const log = row.attempt_log ?? [];
    // Older entries have no time of their own: they came before the next one that has.
    let at = row.at;
    const times = log.map(() => '');
    for (let i = log.length - 1; i >= 0; i--) times[i] = at = log[i]!.at ?? at;
    return log.flatMap((a, i) =>
      a.ungraded
        ? []
        : [
            {
              conceptId: a.concept_id,
              correct: a.correct,
              at: times[i]!,
              source: 'practice' as const,
              questionId: a.question_id ?? null,
              hintsUsed: a.hints_used ?? null,
              gaveUp: a.gave_up,
              question: a.stem_en || null,
              difficulty: a.difficulty ?? null,
            },
          ],
    );
  });
}

const EXAM_TOPICS: Record<string, Record<string, string>> = examTopics;

/** An id can hold a new question after an exam is corrected, so the text has to match too. */
function examTopic(examId: string | null | undefined, q: { id: string; stem?: string }) {
  const now = getMockExamById(examId ?? '')
    ?.sections.flatMap((s) => s.questions)
    .find((x) => x.id === q.id);
  if (!now || (q.stem !== now.body_he && q.stem !== now.body_en)) return undefined;
  return EXAM_TOPICS[examId ?? '']?.[q.id];
}

/**
 * Items without a score are skipped: we do not know if they were right. A full
 * exam files its questions under chapters, so their topics come from a list, and
 * it lets the student choose questions, so an empty answer there says nothing.
 */
export function answersFromTests(rows: TestRow[]): AnswerRecord[] {
  return rows.flatMap((row) => {
    const isExam = row.kind === 'mock_exam_seed';
    const written = new Set(
      (row.answers ?? []).filter((a) => a.chosen?.trim()).map((a) => a.item_id),
    );
    return (row.questions ?? []).flatMap((q) => {
      const score = row.item_scores?.[q.id];
      const topic = isExam ? examTopic(row.quiz_id, q) : q.topic;
      if (typeof score !== 'number' || !topic || (isExam && !written.has(q.id))) return [];
      return [
        {
          conceptId: topic,
          correct: score >= RIGHT_FROM,
          at: row.at,
          source: 'test' as const,
          questionId: q.id,
          hintsUsed: null,
          gaveUp: false,
        },
      ];
    });
  });
}

async function read<T>(what: string, fallback: T, query: () => Promise<T>): Promise<T> {
  if (!sql) return fallback;
  try {
    return await query();
  } catch (err) {
    logger.warn(`[student-picture] ${what} not read`, { err: loggableError(err) });
    return fallback;
  }
}

/** The student's latest graded answers, in practice and in tests. */
export async function loadAnswers(learnerId: string): Promise<AnswerRecord[]> {
  const [practice, tests] = await Promise.all([
    read(
      'practice',
      [],
      async () =>
        (await sql!`
          SELECT attempt_log, COALESCE(ended_at, created_at)::text AS at
          FROM practice_sessions
          WHERE user_id = ${learnerId} AND attempted > 0
          ORDER BY created_at DESC LIMIT ${PRACTICE_SESSIONS}
        `) as PracticeRow[],
    ),
    read(
      'tests',
      [],
      // Only released results: a student must not learn a sealed score here.
      async () =>
        (await sql!`
          SELECT kind, quiz_id, questions, answers, item_scores, created_at::text AS at
          FROM test_attempts
          WHERE learner_id = ${learnerId} AND grading_status = 'complete'
          ORDER BY created_at DESC LIMIT ${TESTS}
        `) as TestRow[],
    ),
  ]);
  return [...answersFromPractice(practice), ...answersFromTests(tests)];
}

/** Pass `profile` and `plan` when they are already loaded, to skip those reads. */
export async function loadStudentPicture(
  learnerId: string,
  loaded: { profile?: LearnerProfileRow | null; plan?: LearningPlan | null } = {},
): Promise<StudentPicture> {
  const [profile, plan, mastery, answers] = await Promise.all([
    loaded.profile !== undefined
      ? loaded.profile
      : read('profile', null, () => getLearnerProfile(learnerId)),
    loaded.plan !== undefined ? loaded.plan : read('plan', null, () => getCurrentPlan(learnerId)),
    read(
      'mastery',
      [],
      async () =>
        (await sql!`
          SELECT concept_id AS "conceptId", score::float AS score,
                 data_points::int AS "dataPoints", last_activity::text AS "lastActivity"
          FROM concept_mastery WHERE learner_id = ${learnerId}
        `) as MasteryRecord[],
    ),
    loadAnswers(learnerId),
  ]);

  const week = plan ? currentActiveWeek(plan) : undefined;
  return buildStudentPicture({
    profile,
    mastery,
    answers,
    activeWeekConceptIds: (week?.concepts ?? [])
      .filter((c) => c.kind !== 'rest')
      .map((c) => c.concept_id),
  });
}
