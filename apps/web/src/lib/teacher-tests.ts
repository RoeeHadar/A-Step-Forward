/**
 * Tests a teacher writes and gives to connected students.
 *
 * As with tasks, every query joins an accepted teacher link. Answers, suggested
 * points and the teacher's marks stay here; a result reaches the student's tests
 * (`test_attempts`) only when the teacher releases it. Tables: migration 0028;
 * before it has run, reads return nothing.
 */
import 'server-only';
import { randomUUID } from 'node:crypto';
import { neon, neonConfig } from '@neondatabase/serverless';
import { tellApart } from '@/lib/class-overview';
import { perTopicFromItemScores } from '@/lib/process-grader';
import { createNotification } from '@/lib/social-db';
import { storableJson } from '@/lib/storable';
import {
  ensureTestAttemptsTable,
  weakTopics,
  type TestAttemptItemFeedback,
} from '@/lib/test-attempts';
import { topicNames } from '@/lib/student-picture';
import {
  answerText,
  cleanAnswers,
  endsAt,
  forStudent,
  GRACE_MINUTES,
  PASS_MARK,
  questionPoints,
  questionText,
  solutionText,
  testScore,
  testState,
  type Mark,
  type OpenQuestion,
  type Suggestion,
  type TestAnswers,
  type TestQuestion,
  type TestSetup,
  type TestState,
} from '@/lib/teacher-test';

neonConfig.fetchConnectionCache = true;
const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

function requireSql() {
  if (!sql) throw new Error('DATABASE_URL is not set');
  return sql;
}

const isUuid = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
/** The migration has not run yet. */
const noTable = (err: unknown): [] => {
  if ((err as { code?: string }).code === '42P01') return [];
  throw err;
};
const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);

export interface TestHead {
  id: string;
  title: string;
  note: string | null;
  minutes: number;
  dueAt: string | null;
  sentAt: string | null;
}

export interface NewTest extends Omit<TestHead, 'id' | 'sentAt'> {
  setup: TestSetup;
}

/** Questions for everyone, or by student when each gets their own. */
export interface Sheets {
  shared: TestQuestion[];
  own: Record<string, TestQuestion[]>;
}

/**
 * Saves a draft for those of `studentIds` who are connected. False when none is.
 * With no `studentIds` it is a test on paper, for a class that is not on the site.
 */
export async function createTest(
  teacherId: string,
  id: string,
  test: NewTest,
  studentIds: string[],
  sheets: Sheets,
): Promise<boolean> {
  if (studentIds.length === 0) {
    await requireSql()`
      INSERT INTO teacher_tests (id, teacher_id, title, note, minutes, due_at, setup, questions)
      VALUES (${id}::uuid, ${teacherId}, ${test.title}, ${test.note}, ${test.minutes}::int, NULL,
              ${JSON.stringify(test.setup)}::jsonb, ${JSON.stringify(sheets.shared)}::jsonb)
      ON CONFLICT (id) DO NOTHING
    `;
    return (await paperTests(teacherId, id)).length > 0;
  }
  const rows = await requireSql()`
    WITH who AS (
      SELECT DISTINCT student_id FROM teacher_student_links
      WHERE teacher_id = ${teacherId} AND status = 'accepted' AND student_id = ANY(${studentIds}::text[])
    ), test AS (
      INSERT INTO teacher_tests (id, teacher_id, title, note, minutes, due_at, setup, questions)
      SELECT ${id}::uuid, ${teacherId}, ${test.title}, ${test.note}, ${test.minutes}::int,
             ${test.dueAt}::timestamptz, ${JSON.stringify(test.setup)}::jsonb,
             ${JSON.stringify(sheets.shared)}::jsonb
      WHERE EXISTS (SELECT 1 FROM who)
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    )
    INSERT INTO teacher_test_students (test_id, student_id, questions)
    SELECT test.id, who.student_id,
           CASE WHEN ${test.setup.perStudent}::boolean
             THEN COALESCE(${JSON.stringify(sheets.own)}::jsonb -> who.student_id, '[]'::jsonb) END
    FROM test, who
    RETURNING test_id
  `;
  if (rows.length > 0) return true;
  // Sent again after the first answer was lost: the draft is already there.
  return (await readRows({ teacherId, testId: id })).length > 0;
}

interface Row {
  id: string;
  title: string;
  note: string | null;
  minutes: number;
  dueAt: string | null;
  createdAt: string;
  sentAt: string | null;
  setup: TestSetup;
  shared: TestQuestion[];
  studentId: string;
  studentName: string;
  username: string;
  own: TestQuestion[] | null;
  startedAt: string | null;
  submittedAt: string | null;
  answers: TestAnswers;
  suggestions: Record<string, Suggestion>;
  marks: Record<string, Mark> | null;
  checkedAt: string | null;
  releasedAt: string | null;
  attemptId: string | null;
}

async function readRows(where: {
  teacherId?: string;
  studentId?: string;
  testId?: string;
}): Promise<Row[]> {
  if (!sql || (where.testId && !isUuid(where.testId))) return [];
  // Time ran out while the page was closed: what was saved is what was handed in.
  await sql`
    UPDATE teacher_test_students ts
    SET submitted_at = ts.started_at + make_interval(mins => t.minutes)
    FROM teacher_tests t
    WHERE t.id = ts.test_id AND ts.submitted_at IS NULL AND ts.started_at IS NOT NULL
      AND NOW() > ts.started_at + make_interval(mins => t.minutes + ${GRACE_MINUTES}::int)
      AND (${where.teacherId ?? null}::text IS NULL OR t.teacher_id = ${where.teacherId ?? null})
      AND (${where.studentId ?? null}::text IS NULL OR ts.student_id = ${where.studentId ?? null})
  `.catch(noTable);
  const rows = (await sql`
    SELECT t.id::text AS id, t.title, t.note, t.minutes, t.due_at AS "dueAt",
           t.created_at AS "createdAt", t.sent_at AS "sentAt", t.setup, t.questions AS shared,
           ts.student_id AS "studentId", u.real_name AS "studentName", u.username,
           ts.questions AS own, ts.started_at AS "startedAt", ts.submitted_at AS "submittedAt",
           ts.answers, ts.suggestions, ts.marks, ts.checked_at AS "checkedAt",
           ts.released_at AS "releasedAt", ts.attempt_id::text AS "attemptId"
    FROM teacher_tests t
    JOIN teacher_test_students ts ON ts.test_id = t.id
    JOIN teacher_student_links l
      ON l.teacher_id = t.teacher_id AND l.student_id = ts.student_id AND l.status = 'accepted'
    JOIN app_users u ON u.clerk_user_id = ts.student_id
    WHERE t.cancelled_at IS NULL
      AND (${where.teacherId ?? null}::text IS NULL OR t.teacher_id = ${where.teacherId ?? null})
      AND (${where.studentId ?? null}::text IS NULL
        OR (ts.student_id = ${where.studentId ?? null} AND t.sent_at IS NOT NULL))
      AND (${where.testId ?? null}::uuid IS NULL OR t.id = ${where.testId ?? null}::uuid)
    ORDER BY t.created_at DESC, u.real_name, ts.student_id
  `.catch(noTable)) as Row[];
  return rows.map((r) => ({
    ...r,
    dueAt: iso(r.dueAt),
    createdAt: iso(r.createdAt)!,
    sentAt: iso(r.sentAt),
    startedAt: iso(r.startedAt),
    submittedAt: iso(r.submittedAt),
    checkedAt: iso(r.checkedAt),
    releasedAt: iso(r.releasedAt),
  }));
}

const questionsOf = (r: Row) => r.own ?? r.shared;

/**
 * Tests on paper: nobody on the site ever had them. A test whose students all
 * disconnected still has its rows, and stays out of sight.
 */
async function paperTests(teacherId: string, testId: string | null = null) {
  if (!sql || (testId && !isUuid(testId))) return [];
  const rows = (await sql`
    SELECT t.id::text AS id, t.title, t.note, t.minutes, t.setup, t.questions AS shared,
           t.created_at AS "createdAt"
    FROM teacher_tests t
    WHERE t.teacher_id = ${teacherId} AND t.sent_at IS NULL AND t.cancelled_at IS NULL
      AND (${testId}::uuid IS NULL OR t.id = ${testId}::uuid)
      AND NOT EXISTS (SELECT 1 FROM teacher_test_students ts WHERE ts.test_id = t.id)
    ORDER BY t.created_at DESC
  `.catch(noTable)) as Array<
    Pick<Row, 'id' | 'title' | 'note' | 'minutes' | 'setup' | 'shared' | 'createdAt'>
  >;
  return rows.map((r) => ({
    ...r,
    createdAt: iso(r.createdAt)!,
    dueAt: null,
    sentAt: null,
    students: [],
  }));
}

export interface TestSummary extends TestHead {
  students: string[];
  submitted: number;
  toCheck: string[];
  released: number;
}

export async function testsOfTeacher(teacherId: string): Promise<TestSummary[]> {
  const tests = new Map<string, TestSummary & { createdAt: string }>();
  const [rows, paper] = await Promise.all([readRows({ teacherId }), paperTests(teacherId)]);
  for (const { id, title, note, minutes, dueAt, sentAt, createdAt } of paper) {
    tests.set(id, {
      ...{ id, title, note, minutes, dueAt, sentAt, createdAt },
      ...{ students: [], submitted: 0, toCheck: [], released: 0 },
    });
  }
  for (const r of rows) {
    const { id, title, note, minutes, dueAt, sentAt, createdAt } = r;
    const t = tests.get(id) ?? {
      ...{ id, title, note, minutes, dueAt, sentAt, createdAt },
      students: [],
      submitted: 0,
      toCheck: [],
      released: 0,
    };
    t.students.push(r.studentId);
    if (r.submittedAt) t.submitted += 1;
    if (testState(r) === 'sent') t.toCheck.push(r.studentId);
    if (r.releasedAt) t.released += 1;
    tests.set(id, t);
  }
  return [...tests.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface StudentSheet {
  studentId: string;
  name: string;
  state: TestState;
  questions: TestQuestion[];
  answers: TestAnswers;
  suggestions: Record<string, Suggestion>;
  marks: Record<string, Mark> | null;
  attemptId: string | null;
}

export interface TeacherTest extends TestHead {
  setup: TestSetup;
  shared: TestQuestion[];
  /** None: a test on paper. */
  students: StudentSheet[];
}

/** What students see now: a released result can be corrected on the student's page. */
async function releasedMarks(attemptIds: string[]): Promise<Map<string, Record<string, Mark>>> {
  if (!sql || attemptIds.length === 0) return new Map();
  const rows = (await sql`
    SELECT id::text AS id, item_feedback AS items FROM test_attempts
    WHERE id = ANY(${attemptIds}::uuid[])
  `) as Array<{ id: string; items: Record<string, TestAttemptItemFeedback> }>;
  return new Map(
    rows.map((r) => [
      r.id,
      Object.fromEntries(
        Object.entries(r.items).map(([q, f]) => [
          q,
          { points: f.points_earned ?? 0, note: f.teacher_note ?? '' },
        ]),
      ),
    ]),
  );
}

export async function testOfTeacher(
  teacherId: string,
  testId: string,
): Promise<TeacherTest | null> {
  const rows = await readRows({ teacherId, testId });
  const first = rows[0];
  if (!first) return (await paperTests(teacherId, testId))[0] ?? null;
  const names = tellApart(
    rows.map((r) => ({ id: r.studentId, name: r.studentName, username: r.username })),
  );
  const { id, title, note, minutes, dueAt, sentAt, setup, shared } = first;
  const corrected = await releasedMarks(rows.flatMap((r) => r.attemptId ?? []));
  return {
    ...{ id, title, note, minutes, dueAt, sentAt, setup, shared },
    students: rows.map((r) => ({
      studentId: r.studentId,
      name: names.get(r.studentId)!,
      state: testState(r),
      questions: questionsOf(r),
      answers: r.submittedAt ? r.answers : {},
      suggestions: r.suggestions,
      marks: corrected.get(r.attemptId ?? '') ?? r.marks,
      attemptId: r.attemptId,
    })),
  };
}

export interface StudentTest extends Omit<TestHead, 'sentAt'> {
  state: 'new' | 'closed' | 'working' | 'sent' | 'released';
  lang: 'he' | 'en';
  questions: number;
  endsAt: string | null;
  attemptId: string | null;
}

/** What the student may know. Marks that wait for the teacher look like "sent". */
function studentTest(r: Row): StudentTest {
  const state = testState(r);
  const { id, title, note, minutes, dueAt } = r;
  return {
    ...{ id, title, note, minutes, dueAt },
    state:
      state === 'checked'
        ? 'sent'
        : state === 'new' && dueAt && Date.parse(dueAt) < Date.now()
          ? 'closed'
          : state,
    lang: r.setup.lang,
    questions: questionsOf(r).length,
    endsAt: r.startedAt ? endsAt(r.startedAt, minutes) : null,
    attemptId: state === 'released' ? r.attemptId : null,
  };
}

export async function testsOfStudent(studentId: string): Promise<StudentTest[]> {
  return (await readRows({ studentId })).map(studentTest);
}

/** One test. The questions come only while the student is working on them. */
export async function testOfStudent(
  studentId: string,
  testId: string,
): Promise<{
  test: StudentTest;
  open: { questions: OpenQuestion[]; answers: TestAnswers } | null;
} | null> {
  const row = (await readRows({ studentId, testId }))[0];
  if (!row) return null;
  const test = studentTest(row);
  return {
    test,
    open:
      test.state === 'working'
        ? { questions: questionsOf(row).map(forStudent), answers: row.answers }
        : null,
  };
}

/** Saves a draft. False when it is not theirs or was already sent. */
export async function saveDraft(
  teacherId: string,
  testId: string,
  test: Pick<TestHead, 'title' | 'note' | 'minutes' | 'dueAt'>,
  sheets: Sheets,
): Promise<boolean> {
  if (!isUuid(testId)) return false;
  const rows = await requireSql()`
    WITH test AS (
      UPDATE teacher_tests
      SET title = ${test.title}, note = ${test.note}, minutes = ${test.minutes}::int,
          due_at = ${test.dueAt}::timestamptz, questions = ${JSON.stringify(sheets.shared)}::jsonb
      WHERE id = ${testId}::uuid AND teacher_id = ${teacherId}
        AND sent_at IS NULL AND cancelled_at IS NULL
      RETURNING id
    ), own AS (
      UPDATE teacher_test_students ts
      SET questions = ${JSON.stringify(sheets.own)}::jsonb -> ts.student_id
      FROM test
      WHERE ts.test_id = test.id AND ts.questions IS NOT NULL
        AND ${JSON.stringify(sheets.own)}::jsonb ? ts.student_id
    )
    SELECT id FROM test
  `;
  return rows.length > 0;
}

/** Gives the test to its students. Sending twice gives it once. */
export async function sendTest(teacherId: string, testId: string): Promise<boolean> {
  if (!isUuid(testId)) return false;
  // Someone who disconnected meanwhile is left out for good: the teacher no longer
  // saw their questions, so a later reconnect must not bring this test.
  const rows = await requireSql()`
    WITH sent AS (
      UPDATE teacher_tests SET sent_at = NOW()
      WHERE id = ${testId}::uuid AND teacher_id = ${teacherId}
        AND sent_at IS NULL AND cancelled_at IS NULL
      RETURNING id
    ), gone AS (
      DELETE FROM teacher_test_students ts USING sent
      WHERE ts.test_id = sent.id AND NOT EXISTS (
        SELECT 1 FROM teacher_student_links l
        WHERE l.teacher_id = ${teacherId} AND l.student_id = ts.student_id AND l.status = 'accepted')
    )
    SELECT id FROM sent
  `;
  const given = await readRows({ teacherId, testId });
  if (rows.length === 0) return given.some((r) => r.sentAt);
  // The test is given. A notice that fails must not undo that.
  await Promise.allSettled(
    given.map((r) =>
      createNotification({
        userId: r.studentId,
        kind: 'teacher_test',
        title: 'מבחן חדש מהמורה',
        body: r.title.slice(0, 240),
        payload: { test_id: testId },
        href: `/app/teacher-tests/${testId}`,
      }),
    ),
  );
  return true;
}

/** A new time until which the test can be started. */
export async function moveDue(
  teacherId: string,
  testId: string,
  dueAt: string | null,
): Promise<boolean> {
  if (!isUuid(testId)) return false;
  const rows = await requireSql()`
    UPDATE teacher_tests SET due_at = ${dueAt}::timestamptz
    WHERE id = ${testId}::uuid AND teacher_id = ${teacherId} AND cancelled_at IS NULL
    RETURNING id
  `;
  return rows.length > 0;
}

/** Results that were released stay with the students. */
export async function cancelTest(teacherId: string, testId: string): Promise<boolean> {
  if (!isUuid(testId)) return false;
  const rows = await requireSql()`
    UPDATE teacher_tests SET cancelled_at = NOW()
    WHERE id = ${testId}::uuid AND teacher_id = ${teacherId} AND cancelled_at IS NULL
    RETURNING id
  `;
  return rows.length > 0;
}

/** Starts the clock. Starting again changes nothing. */
export async function startTest(studentId: string, testId: string): Promise<boolean> {
  if (!isUuid(testId)) return false;
  const rows = await requireSql()`
    UPDATE teacher_test_students ts SET started_at = COALESCE(ts.started_at, NOW())
    FROM teacher_tests t, teacher_student_links l
    WHERE ts.test_id = ${testId}::uuid AND ts.student_id = ${studentId}
      AND t.id = ts.test_id AND t.sent_at IS NOT NULL AND t.cancelled_at IS NULL
      AND (ts.started_at IS NOT NULL OR t.due_at IS NULL OR t.due_at > NOW())
      AND l.teacher_id = t.teacher_id AND l.student_id = ts.student_id AND l.status = 'accepted'
    RETURNING ts.test_id
  `;
  return rows.length > 0;
}

/** Keeps what was written so far, and hands it in when `submit`. False once it is closed. */
export async function saveAnswers(
  studentId: string,
  testId: string,
  answers: TestAnswers,
  submit: boolean,
): Promise<boolean> {
  const row = (await readRows({ studentId, testId }))[0];
  if (!row) return false;
  const kept = cleanAnswers(questionsOf(row), answers);
  const rows = (await requireSql()`
    UPDATE teacher_test_students ts
    SET answers = ${JSON.stringify(kept)}::jsonb,
        submitted_at = CASE WHEN ${submit}::boolean THEN NOW() END
    FROM teacher_tests t, teacher_student_links l, app_users u
    WHERE ts.test_id = ${testId}::uuid AND ts.student_id = ${studentId}
      AND ts.started_at IS NOT NULL AND ts.submitted_at IS NULL
      AND NOW() <= ts.started_at + make_interval(mins => t.minutes + ${GRACE_MINUTES}::int)
      AND t.id = ts.test_id AND t.cancelled_at IS NULL
      AND l.teacher_id = t.teacher_id AND l.student_id = ts.student_id AND l.status = 'accepted'
      AND u.clerk_user_id = ts.student_id
    RETURNING t.teacher_id, t.title, u.real_name
  `) as Array<{ teacher_id: string; title: string; real_name: string }>;
  const saved = rows[0];
  if (!saved) return false;
  if (submit) {
    await createNotification({
      userId: saved.teacher_id,
      kind: 'test_answers',
      title: `מבחן הוגש: ${saved.real_name}`,
      body: saved.title.slice(0, 240),
      payload: { test_id: testId, student_id: studentId },
      href: `/educator/tests/${testId}?student=${encodeURIComponent(studentId)}`,
    }).catch(() => null);
  }
  return true;
}

export async function saveSuggestion(
  teacherId: string,
  testId: string,
  studentId: string,
  questionId: string,
  suggestion: Suggestion,
): Promise<void> {
  await requireSql()`
    UPDATE teacher_test_students ts
    SET suggestions = ts.suggestions || ${JSON.stringify({ [questionId]: storableJson(suggestion) })}::jsonb
    FROM teacher_tests t
    WHERE ts.test_id = ${testId}::uuid AND ts.student_id = ${studentId}
      AND t.id = ts.test_id AND t.teacher_id = ${teacherId}
  `;
}

/** The teacher's own points and notes for one student. Not after the release. */
export async function saveMarks(
  teacherId: string,
  testId: string,
  studentId: string,
  marks: Record<string, Mark>,
): Promise<boolean> {
  if (!isUuid(testId)) return false;
  const rows = await requireSql()`
    UPDATE teacher_test_students ts SET marks = ${JSON.stringify(marks)}::jsonb, checked_at = NOW()
    FROM teacher_tests t, teacher_student_links l
    WHERE ts.test_id = ${testId}::uuid AND ts.student_id = ${studentId}
      AND ts.submitted_at IS NOT NULL AND ts.released_at IS NULL
      AND t.id = ts.test_id AND t.teacher_id = ${teacherId} AND t.cancelled_at IS NULL
      AND l.teacher_id = t.teacher_id AND l.student_id = ts.student_id AND l.status = 'accepted'
    RETURNING ts.test_id
  `;
  return rows.length > 0;
}

/**
 * Shows every checked result to its student: a finished test among their tests,
 * which the student picture counts like any other. One statement for each student,
 * so a result is either released with its marks or not at all.
 */
export async function releaseTest(teacherId: string, testId: string): Promise<number> {
  const s = requireSql();
  if (!(await ensureTestAttemptsTable())) throw new Error('test_attempts is not ready');
  let released = 0;
  for (const r of await readRows({ teacherId, testId })) {
    if (testState(r) !== 'checked' || !r.marks) continue;
    const { marks } = r;
    const questions = questionsOf(r);
    const { score, byQuestion } = testScore(questions, marks);
    const perTopic = perTopicFromItemScores(
      questions.flatMap((q) => (q.topic ? [{ id: q.id, topic: q.topic }] : [])),
      byQuestion,
    );
    const id = randomUUID();
    const rows = await s`
      WITH mine AS (
        UPDATE teacher_test_students ts SET released_at = NOW(), attempt_id = ${id}::uuid
        FROM teacher_tests t
        WHERE ts.test_id = ${testId}::uuid AND ts.student_id = ${r.studentId}
          AND ts.released_at IS NULL AND ts.checked_at IS NOT NULL
          AND ts.marks = ${JSON.stringify(marks)}::jsonb
          AND t.id = ts.test_id AND t.teacher_id = ${teacherId} AND t.cancelled_at IS NULL
        RETURNING ts.submitted_at
      )
      INSERT INTO test_attempts (
        id, learner_id, kind, quiz_id, locale, score, passed, pass_threshold, per_topic,
        weak_concepts, questions, answers, feedback, grading_status, item_feedback, item_scores,
        created_at
      )
      SELECT ${id}::uuid, ${r.studentId}, 'teacher_test', ${testId}, ${r.setup.lang}, ${score}::float,
             ${score >= PASS_MARK}::boolean, ${PASS_MARK}::float, ${JSON.stringify(perTopic)}::jsonb,
             ${weakTopics(perTopic)}::text[],
             ${JSON.stringify(
               questions.map((q) => ({
                 id: q.id,
                 topic: q.topic ?? '',
                 subject: '',
                 stem: questionText(q, r.setup.lang),
                 options: [],
                 correct: '',
                 kind: 'open',
                 model_answer: solutionText(q, r.setup.lang),
                 rubric: q.rubric,
                 total_points: questionPoints(q),
               })),
             )}::jsonb,
             ${JSON.stringify(
               questions.map((q) => ({
                 item_id: q.id,
                 chosen: answerText(q, r.answers, r.setup.lang),
               })),
             )}::jsonb,
             ${JSON.stringify({ test_title: r.title })}::jsonb, 'complete',
             ${JSON.stringify(
               Object.fromEntries(
                 questions.map((q) => [
                   q.id,
                   {
                     item_id: q.id,
                     status: 'graded',
                     teacher_note: marks[q.id]?.note ?? '',
                     points_earned: marks[q.id]?.points ?? 0,
                     points_available: questionPoints(q),
                     process_score: byQuestion[q.id],
                   },
                 ]),
               ),
             )}::jsonb,
             ${JSON.stringify(byQuestion)}::jsonb, submitted_at
      FROM mine
      RETURNING id
    `;
    if (rows.length === 0) continue;
    released += 1;
    await createNotification({
      userId: r.studentId,
      kind: 'test_released',
      title: 'המורה בדק את המבחן שלך',
      body: r.title.slice(0, 240),
      payload: { attempt_id: id },
      href: `/app/tests/${id}`,
    }).catch(() => null);
  }
  return released;
}

/** What the teacher's suggested name for a new test is made of. */
export const defaultTitle = (setup: TestSetup) => {
  const names = setup.topics.slice(0, 2).map((t) => topicNames(t)[setup.lang]);
  if (names.length === 0) return setup.lang === 'he' ? 'מבחן' : 'Test';
  const more = setup.topics.length > 2;
  return setup.lang === 'he'
    ? `מבחן: ${names.join(', ')}${more ? ' ועוד' : ''}`
    : `Test: ${names.join(', ')}${more ? ' and more' : ''}`;
};
