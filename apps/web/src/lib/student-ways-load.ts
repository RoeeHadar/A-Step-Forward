/**
 * Reads and saves how a student understands and solves best.
 *
 * SERVER ONLY, and for the site's own teachers and the student's real teacher
 * only. Never return any of it from a page or route that the student can open.
 */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { questionForm } from '@/lib/question-form';
import { answersFromTests, emptyWithoutTable, type TestRow } from '@/lib/student-picture-load';
import { rankWays, type StudentWays, type Way, type WayEvidence } from '@/lib/student-ways';

neonConfig.fetchConnectionCache = true;
const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

function requireSql() {
  if (!sql) throw new Error('DATABASE_URL is not set');
  return sql;
}

const DAYS = 180;
const MAX_REASON = 500;

export interface WayEvent {
  /** One answer is kept for each key: the first. */
  key: string;
  kind: 'understand' | 'solve' | 'strong' | 'weak' | 'clearer';
  way: Way;
  conceptId?: string | null;
  correct?: boolean;
}

export async function recordWays(learnerId: string, events: WayEvent[]): Promise<void> {
  if (events.length === 0) return;
  await requireSql()`
    INSERT INTO learner_way_events (learner_id, item_key, kind, way, concept_id, correct)
    SELECT ${learnerId}, e->>'key', e->>'kind', e->>'way', e->>'conceptId', (e->>'correct')::boolean
    FROM jsonb_array_elements(${JSON.stringify(events)}::jsonb) e
    ON CONFLICT (learner_id, item_key) DO NOTHING
  `;
}

/** Whether the student answered the first questions. True when that cannot be saved anyway. */
export async function firstQuestionsDone(learnerId: string): Promise<boolean> {
  if (!sql) return true;
  const rows = await sql`
    SELECT 1 FROM learner_way_events
    WHERE learner_id = ${learnerId} AND item_key LIKE 'first:%' LIMIT 1
  `.catch((err) => [...emptyWithoutTable(err), 'no table']);
  return rows.length > 0;
}

/**
 * The teacher's own choice, with what they saw. Null takes it back. False when
 * this student has not accepted this teacher.
 */
export async function setTeacherWay(
  teacherId: string,
  studentId: string,
  way: Way | null,
  reason: string,
): Promise<boolean> {
  const s = requireSql();
  const rows = way
    ? await s`
        INSERT INTO learner_way_events (learner_id, item_key, kind, way, teacher_id, reason)
        SELECT student_id, 'teacher', 'teacher', ${way}::text, teacher_id,
               ${reason.trim().slice(0, MAX_REASON)}::text
        FROM teacher_student_links
        WHERE teacher_id = ${teacherId} AND student_id = ${studentId} AND status = 'accepted'
        ON CONFLICT (learner_id, item_key) DO UPDATE
          SET way = EXCLUDED.way, teacher_id = EXCLUDED.teacher_id, reason = EXCLUDED.reason, at = NOW()
        RETURNING learner_id
      `
    : await s`
        WITH link AS (
          SELECT student_id FROM teacher_student_links
          WHERE teacher_id = ${teacherId} AND student_id = ${studentId} AND status = 'accepted'
        ), gone AS (
          DELETE FROM learner_way_events
          WHERE item_key = 'teacher' AND learner_id IN (SELECT student_id FROM link)
        )
        SELECT student_id FROM link
      `;
  return rows.length > 0;
}

interface EventRow {
  learner: string;
  item_key: string;
  kind: WayEvent['kind'];
  way: Way;
  concept_id: string | null;
  correct: boolean | null;
  at: string;
}

function fromEvent(row: EventRow): WayEvidence[] {
  const base = { way: row.way, conceptId: row.concept_id, at: row.at };
  switch (row.kind) {
    case 'strong':
    case 'weak':
      return (['understand', 'solve'] as const).map((about) => ({
        ...base, about, right: row.kind === 'strong', source: 'said',
      }));
    case 'clearer':
      return [{ ...base, about: 'understand', right: true, source: 'said' }];
    default:
      return [
        {
          ...base,
          about: row.kind,
          right: row.correct === true,
          source: row.item_key.startsWith('first:') ? 'first_check' : 'lesson',
        },
      ];
  }
}

interface PracticeAnswer {
  learner: string;
  question: string | null;
  topic: string;
  stem: string | null;
  alone: boolean;
  at: string;
}

/**
 * One entry for each id, also when nothing is known. It throws when a read
 * fails, because an empty result would say that the student answered nothing.
 */
export async function loadStudentWays(ids: string[]): Promise<Map<string, StudentWays>> {
  if (!sql || ids.length === 0) return new Map();
  const [events, teachers, practice, tests] = await Promise.all([
    sql`
      SELECT learner_id AS learner, item_key, kind, way, concept_id, correct, at::text AS at
      FROM learner_way_events
      WHERE learner_id = ANY(${ids}::text[]) AND kind <> 'teacher'
    `.catch(emptyWithoutTable) as Promise<EventRow[]>,
    // The teacher's choice ends with the connection.
    sql`
      SELECT e.learner_id AS learner, e.way, COALESCE(e.reason, '') AS reason, e.at::text AS at
      FROM learner_way_events e
      JOIN teacher_student_links l
        ON l.student_id = e.learner_id AND l.teacher_id = e.teacher_id AND l.status = 'accepted'
      WHERE e.learner_id = ANY(${ids}::text[]) AND e.kind = 'teacher'
    `.catch(emptyWithoutTable) as Promise<
      Array<{ learner: string; way: Way; reason: string; at: string }>
    >,
    // Left out: a second go right after a mistake, and answers with the solution on screen.
    sql`
      SELECT user_id AS learner, a->>'question_id' AS question, a->>'concept_id' AS topic,
             a->>'stem_en' AS stem,
             (a->>'correct' = 'true' AND a->>'gave_up' IS DISTINCT FROM 'true'
               AND COALESCE(a->>'hints_used', '0') = '0') AS alone,
             COALESCE((a->>'at')::timestamptz, ended_at, created_at)::text AS at
      FROM practice_sessions,
           jsonb_array_elements(CASE WHEN jsonb_typeof(attempt_log) = 'array'
             THEN attempt_log ELSE '[]' END) WITH ORDINALITY AS log(a, n)
      WHERE user_id = ANY(${ids}::text[])
        AND created_at > now() - make_interval(days => ${DAYS}::int)
        AND a->>'concept_id' IS NOT NULL
        AND a->>'ungraded' IS DISTINCT FROM 'true'
        AND a->>'example_shown' IS DISTINCT FROM 'true'
        AND COALESCE(a->>'step', '') NOT IN ('example', 'repair')
      ORDER BY COALESCE((a->>'at')::timestamptz, ended_at, created_at), n
    `.catch(emptyWithoutTable) as Promise<PracticeAnswer[]>,
    sql`
      SELECT learner_id AS learner, kind, quiz_id, questions, answers, item_scores,
             created_at::text AS at
      FROM test_attempts
      WHERE learner_id = ANY(${ids}::text[]) AND grading_status = 'complete'
        AND created_at > now() - make_interval(days => ${DAYS}::int)
    `.catch(emptyWithoutTable) as Promise<Array<TestRow & { learner: string }>>,
  ]);

  const solved = (
    topic: string, stem: string | null | undefined, right: boolean, at: string,
    source: 'practice' | 'test',
  ): WayEvidence[] => {
    const way = questionForm(topic, stem ?? '');
    return way ? [{ about: 'solve', way, conceptId: topic, at, right, source }] : [];
  };

  return new Map(
    ids.map((id) => {
      const seen = new Set<string>();
      const evidence = [
        ...events.filter((e) => e.learner === id).flatMap(fromEvent),
        ...practice.flatMap((a) => {
          if (a.learner !== id || (a.question && seen.has(a.question))) return [];
          if (a.question) seen.add(a.question);
          return solved(a.topic, a.stem, a.alone, a.at, 'practice');
        }),
        ...tests.flatMap((row) => {
          if (row.learner !== id) return [];
          const stems = new Map(
            (row.questions as Array<{ id: string; stem?: string }> | null)?.map((q) => [q.id, q.stem]),
          );
          return answersFromTests([row]).flatMap((a) =>
            solved(a.conceptId, stems.get(a.questionId!), a.correct, a.at, 'test'),
          );
        }),
      ].map((e) => ({ ...e, at: new Date(e.at).toISOString() }));
      evidence.sort((a, b) => b.at.localeCompare(a.at));

      const understand = rankWays(evidence, 'understand');
      const chosen = teachers.find((t) => t.learner === id);
      // The best of five often looks a bit better by chance. That must not contradict a teacher.
      const clear = understand.sure === 'known';
      return [
        id,
        {
          understand,
          solve: rankWays(evidence, 'solve'),
          teacher: chosen
            ? {
                way: chosen.way,
                reason: chosen.reason,
                at: new Date(chosen.at).toISOString(),
                agrees: clear ? understand.main === chosen.way : null,
              }
            : null,
          evidence,
        },
      ];
    }),
  );
}
