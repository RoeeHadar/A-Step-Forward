/**
 * Reads the rows behind `buildStudentPicture`. Each read fails on its own: a
 * missing table leaves that part empty, so the picture says less, never wrong.
 */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { currentActiveWeek } from '@/lib/exam-prep';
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
  questions: Array<{ id: string; topic: string }> | null;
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
            },
          ],
    );
  });
}

/** Items without a score are skipped: we do not know if they were right. */
export function answersFromTests(rows: TestRow[]): AnswerRecord[] {
  return rows.flatMap((row) =>
    (row.questions ?? []).flatMap((q) => {
      const score = row.item_scores?.[q.id];
      if (typeof score !== 'number' || !q.topic) return [];
      return [
        {
          conceptId: q.topic,
          correct: score >= RIGHT_FROM,
          at: row.at,
          source: 'test' as const,
          questionId: q.id,
          hintsUsed: null,
          gaveUp: false,
        },
      ];
    }),
  );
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

/** Pass `profile` and `plan` when they are already loaded, to skip those reads. */
export async function loadStudentPicture(
  learnerId: string,
  loaded: { profile?: LearnerProfileRow | null; plan?: LearningPlan | null } = {},
): Promise<StudentPicture> {
  const [profile, plan, mastery, practice, tests] = await Promise.all([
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
          SELECT questions, item_scores, created_at::text AS at
          FROM test_attempts
          WHERE learner_id = ${learnerId} AND grading_status = 'complete'
          ORDER BY created_at DESC LIMIT ${TESTS}
        `) as TestRow[],
    ),
  ]);

  const week = plan ? currentActiveWeek(plan) : undefined;
  return buildStudentPicture({
    profile,
    mastery,
    answers: [...answersFromPractice(practice), ...answersFromTests(tests)],
    activeWeekConceptIds: (week?.concepts ?? [])
      .filter((c) => c.kind !== 'rest')
      .map((c) => c.concept_id),
  });
}
