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
import { LATEST_ANSWERS, type ProofAnswer } from '@/lib/proven-topics';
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

/** The table is made the first time someone practises or takes a test. */
export const emptyWithoutTable = (err: unknown): [] => {
  if ((err as { code?: string }).code === '42P01') return [];
  throw err;
};

/** How far back an answer can still prove a topic. By then it counts for little. */
const PROOF_DAYS = 180;
/** A weekly test answer proves a topic from here, like the mastery line. */
const WEEKLY_FROM = 0.8;

/**
 * The answers behind `provenTopics`. Unlike the picture's reads this goes back by
 * date, so practising more never pushes a proven topic out. It throws when a read
 * fails, because an empty list would say that the student proved nothing.
 */
export async function loadProofAnswers(learnerId: string): Promise<ProofAnswer[]> {
  if (!sql) return [];
  const [practice, tests] = await Promise.all([
    // Left out: answers from before hints were recorded, and right answers with the
    // solved example on screen. Neither says if the student can do it alone.
    sql`
      SELECT "conceptId", at::text AS at, alone, easy, false AS weekly
      FROM (
        SELECT *, row_number() OVER (PARTITION BY "conceptId" ORDER BY at DESC, n DESC) AS latest
        FROM (
          SELECT a->>'concept_id' AS "conceptId",
                 COALESCE((a->>'at')::timestamptz, ended_at, created_at) AS at,
                 (a->>'correct' = 'true' AND a->>'gave_up' IS DISTINCT FROM 'true'
                   AND a->>'hints_used' = '0') AS alone,
                 COALESCE(a->>'difficulty' = 'easy', false) AS easy,
                 n
          FROM practice_sessions,
               jsonb_array_elements(CASE WHEN jsonb_typeof(attempt_log) = 'array'
                 THEN attempt_log ELSE '[]' END) WITH ORDINALITY AS log(a, n)
          WHERE user_id = ${learnerId}
            AND created_at > now() - make_interval(days => ${PROOF_DAYS}::int)
            AND a->>'concept_id' IS NOT NULL
            AND a->>'ungraded' IS DISTINCT FROM 'true'
            AND (a->>'hints_used' IS NOT NULL OR a->>'gave_up' = 'true')
            AND NOT (a->>'correct' = 'true' AND (COALESCE(a->>'step', '') = 'example'
              OR COALESCE(a->>'example_shown', '') = 'true'))
        ) graded
      ) ranked
      WHERE latest <= ${LATEST_ANSWERS}
    `.catch(emptyWithoutTable) as Promise<ProofAnswer[]>,
    // The question texts and answers are only needed to find the topics of a full exam.
    sql`
      SELECT kind, quiz_id, item_scores, created_at::text AS at,
             CASE WHEN kind = 'mock_exam_seed' THEN answers END AS answers,
             (SELECT jsonb_agg(jsonb_build_object('id', q->'id', 'topic', q->'topic', 'stem',
                CASE WHEN kind = 'mock_exam_seed' THEN q->'stem' END))
              FROM jsonb_array_elements(CASE WHEN jsonb_typeof(questions) = 'array'
                THEN questions ELSE '[]' END) q) AS questions
      FROM test_attempts
      WHERE learner_id = ${learnerId} AND grading_status = 'complete'
        AND created_at > now() - make_interval(days => ${PROOF_DAYS}::int)
    `.catch(emptyWithoutTable) as Promise<TestRow[]>,
  ]);
  return [
    ...practice,
    ...tests.flatMap((row) =>
      answersFromTests([row]).map((a) => ({
        conceptId: a.conceptId,
        at: a.at,
        alone: a.correct,
        easy: false,
        weekly:
          row.kind === 'weekly_gate' && (row.item_scores?.[a.questionId!] ?? 0) >= WEEKLY_FROM,
      })),
    ),
  ];
}

/** Pass `profile` and `plan` when they are already loaded, to skip those reads. */
export async function loadStudentPicture(
  learnerId: string,
  loaded: {
    profile?: LearnerProfileRow | null;
    plan?: LearningPlan | null;
  } = {},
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
          SELECT kind, quiz_id, questions, answers, item_scores, created_at::text AS at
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
    activeWeekNumber: week?.week_number ?? null,
  });
}

export interface ClassPicture {
  picture: StudentPicture;
  /** The last answer, lesson or practice we know of. */
  lastActive: string | null;
}

/**
 * The pictures of a whole class in four queries instead of five for each student.
 * Same rows as `loadStudentPicture`, but without the week of the plan. It throws
 * when a read fails: an empty class table would say that nobody answered anything.
 */
export async function loadClassPictures(learnerIds: string[]): Promise<Map<string, ClassPicture>> {
  if (!sql || learnerIds.length === 0) return new Map();
  type Of<T> = T & { learner: string };
  type Time = { learner: string; at: string };
  const [profiles, mastery, practice, tests, submitted, sent, solved] = await Promise.all([
    sql`
      SELECT * FROM learner_profiles WHERE learner_id = ANY(${learnerIds}::text[])
    `.catch(emptyWithoutTable) as Promise<LearnerProfileRow[]>,
    sql`
      SELECT learner_id AS learner, concept_id AS "conceptId", score::float AS score,
             data_points::int AS "dataPoints", last_activity::text AS "lastActivity"
      FROM concept_mastery WHERE learner_id = ANY(${learnerIds}::text[])
    `.catch(emptyWithoutTable) as Promise<Of<MasteryRecord>[]>,
    sql`
      SELECT learner, attempt_log, at::text AS at FROM (
        SELECT user_id AS learner, attempt_log, COALESCE(ended_at, created_at) AS at, created_at,
               row_number() OVER (PARTITION BY user_id ORDER BY created_at DESC) AS latest
        FROM practice_sessions
        WHERE user_id = ANY(${learnerIds}::text[]) AND attempted > 0
      ) p WHERE latest <= ${PRACTICE_SESSIONS} ORDER BY created_at DESC
    `.catch(emptyWithoutTable) as Promise<Of<PracticeRow>[]>,
    sql`
      SELECT learner, kind, quiz_id, questions, answers, item_scores, created_at::text AS at FROM (
        SELECT learner_id AS learner, kind, quiz_id, questions, answers, item_scores, created_at,
               row_number() OVER (PARTITION BY learner_id ORDER BY created_at DESC) AS latest
        FROM test_attempts
        WHERE learner_id = ANY(${learnerIds}::text[]) AND grading_status = 'complete'
      ) t WHERE latest <= ${TESTS} ORDER BY created_at DESC
    `.catch(emptyWithoutTable) as Promise<Of<TestRow>[]>,
    // Only when: a test that still waits for its check, and tasks and tests from the teacher.
    sql`
      SELECT learner_id AS learner, max(created_at)::text AS at FROM test_attempts
      WHERE learner_id = ANY(${learnerIds}::text[]) GROUP BY learner_id
    `.catch(emptyWithoutTable) as Promise<Time[]>,
    sql`
      SELECT student_id AS learner, max(done_at)::text AS at FROM teacher_task_students
      WHERE student_id = ANY(${learnerIds}::text[]) AND done_at IS NOT NULL GROUP BY student_id
    `.catch(emptyWithoutTable) as Promise<Time[]>,
    sql`
      SELECT student_id AS learner, max(started_at)::text AS at FROM teacher_test_students
      WHERE student_id = ANY(${learnerIds}::text[]) AND started_at IS NOT NULL GROUP BY student_id
    `.catch(emptyWithoutTable) as Promise<Time[]>,
  ]);
  const mine = <T extends { learner: string }>(rows: T[], id: string) =>
    rows.filter((r) => r.learner === id);
  return new Map(
    learnerIds.map((id) => {
      const own = {
        mastery: mine(mastery, id),
        practice: mine(practice, id),
        tests: mine(tests, id),
      };
      const times = [
        ...own.mastery.map((m) => m.lastActivity),
        ...[...own.practice, ...mine(submitted, id), ...mine(sent, id), ...mine(solved, id)].map((r) => r.at),
      ].flatMap((t) => (t ? [Date.parse(t)] : []));
      return [
        id,
        {
          picture: buildStudentPicture({
            profile: profiles.find((p) => p.learner_id === id) ?? null,
            mastery: own.mastery,
            answers: [...answersFromPractice(own.practice), ...answersFromTests(own.tests)],
            activeWeekConceptIds: [],
          }),
          lastActive: times.length > 0 ? new Date(Math.max(...times)).toISOString() : null,
        },
      ];
    }),
  );
}
