/**
 * A teacher's classes and the tasks they give.
 *
 * Every query joins an accepted teacher link, so a teacher reaches only students
 * who said yes, and both sides stop seeing the tasks when the link ends. The
 * tables come from migration 0026; before it has run, reads return nothing.
 */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { createNotification } from '@/lib/social-db';
import { tellApart } from '@/lib/class-overview';
import { topicNames } from '@/lib/student-picture';
import {
  TASK_LIMIT,
  taskProgress,
  type TaskAnswer,
  type TaskKind,
  type TaskProgress,
} from '@/lib/teacher-task-state';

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

export interface TeacherClass {
  id: string;
  name: string;
  studentIds: string[];
}

export async function listClasses(teacherId: string): Promise<TeacherClass[]> {
  if (!sql) return [];
  return (await sql`
    SELECT c.id::text AS id, c.name,
           COALESCE(array_agg(l.student_id) FILTER (WHERE l.student_id IS NOT NULL), '{}') AS "studentIds"
    FROM teacher_classes c
    LEFT JOIN teacher_class_members m ON m.class_id = c.id
    LEFT JOIN teacher_student_links l
      ON l.student_id = m.student_id AND l.teacher_id = c.teacher_id AND l.status = 'accepted'
    WHERE c.teacher_id = ${teacherId}
    GROUP BY c.id ORDER BY c.created_at
  `.catch(noTable)) as TeacherClass[];
}

/** Makes a class, or renames one and sets who is in it. Null when it is not theirs. */
export async function saveClass(input: {
  teacherId: string;
  classId?: string;
  name: string;
  studentIds: string[];
}): Promise<string | null> {
  const s = requireSql();
  if (input.classId && !isUuid(input.classId)) return null;
  // One statement, so a class is never left half changed.
  const rows = (await s`
    WITH made AS (
      INSERT INTO teacher_classes (teacher_id, name)
      SELECT ${input.teacherId}, ${input.name} WHERE ${input.classId ?? null}::uuid IS NULL
      RETURNING id
    ), renamed AS (
      UPDATE teacher_classes SET name = ${input.name}
      WHERE id = ${input.classId ?? null}::uuid AND teacher_id = ${input.teacherId}
      RETURNING id
    ), class AS (SELECT id FROM made UNION ALL SELECT id FROM renamed),
    gone AS (
      DELETE FROM teacher_class_members
      WHERE class_id IN (SELECT id FROM class) AND student_id <> ALL(${input.studentIds}::text[])
    ), added AS (
      INSERT INTO teacher_class_members (class_id, student_id)
      SELECT class.id, l.student_id FROM class, teacher_student_links l
      WHERE l.teacher_id = ${input.teacherId} AND l.status = 'accepted'
        AND l.student_id = ANY(${input.studentIds}::text[])
      ON CONFLICT DO NOTHING
    )
    SELECT id::text AS id FROM class
  `) as Array<{ id: string }>;
  return rows[0]?.id ?? null;
}

export async function deleteClass(teacherId: string, classId: string): Promise<boolean> {
  if (!isUuid(classId)) return false;
  const rows = await requireSql()`
    DELETE FROM teacher_classes WHERE id = ${classId}::uuid AND teacher_id = ${teacherId} RETURNING id
  `;
  return rows.length > 0;
}

export interface NewTask {
  kind: TaskKind;
  conceptId: string | null;
  items: number | null;
  title: string | null;
  note: string | null;
  dueAt: string | null;
}

/** Gives a task to those of `studentIds` who are connected. Null when none is. */
export async function createTask(
  teacherId: string,
  studentIds: string[],
  task: NewTask,
  wantedId?: string,
): Promise<{ id: string; studentIds: string[] } | null> {
  const rows = (await requireSql()`
    WITH who AS (
      SELECT DISTINCT student_id FROM teacher_student_links
      WHERE teacher_id = ${teacherId} AND status = 'accepted' AND student_id = ANY(${studentIds}::text[])
    ), task AS (
      INSERT INTO teacher_tasks (id, teacher_id, kind, concept_id, items, title, note, due_at)
      SELECT COALESCE(${wantedId ?? null}::uuid, gen_random_uuid()), ${teacherId}, ${task.kind}, ${task.conceptId}, ${task.items}::int, ${task.title},
             ${task.note}, ${task.dueAt}::timestamptz
      WHERE EXISTS (SELECT 1 FROM who)
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    )
    INSERT INTO teacher_task_students (task_id, student_id)
    SELECT task.id, who.student_id FROM task, who
    RETURNING task_id::text AS id, student_id
  `) as Array<{ id: string; student_id: string }>;
  const id = rows[0]?.id;
  if (!id) {
    // Sent again after the first answer was lost: the task is already there.
    const before = wantedId ? await tasksOfTeacher(teacherId, wantedId) : [];
    return before[0] ? { id: before[0].id, studentIds: before.map((t) => t.studentId) } : null;
  }
  const given = rows.map((r) => r.student_id);
  const what = task.title ?? topicNames(task.conceptId ?? '').he;
  // The task is saved. A notice that fails must not make the teacher send it twice.
  await Promise.allSettled(
    given.map((studentId) =>
      createNotification({
        userId: studentId,
        kind: 'teacher_task',
        title: 'משימה חדשה מהמורה',
        body: what.slice(0, 240),
        payload: { task_id: id },
        href: `/app/tasks/${id}`,
      }),
    ),
  );
  return { id, studentIds: given };
}

export interface StudentTask extends NewTask {
  id: string;
  createdAt: string;
  studentId: string;
  studentName: string;
  answer: string | null;
  reply: string | null;
  progress: TaskProgress;
}

interface Row extends Omit<StudentTask, 'progress'> {
  username: string;
  doneAt: string | null;
  repliedAt: string | null;
  answers: TaskAnswer[] | null;
}

/** One row for each student of each task. The practice behind it is read only by its owner's id. */
async function readTasks(where: {
  teacherId?: string;
  studentId?: string;
  taskId?: string;
}): Promise<StudentTask[]> {
  if (!sql || (where.taskId && !isUuid(where.taskId))) return [];
  const rows = (await sql`
    SELECT t.id::text AS id, t.kind, t.concept_id AS "conceptId", t.items, t.title, t.note,
           t.due_at AS "dueAt", t.created_at AS "createdAt",
           ts.student_id AS "studentId", u.real_name AS "studentName", u.username,
           ts.answer, ts.reply, ts.done_at AS "doneAt", ts.replied_at AS "repliedAt"
    FROM (
      SELECT * FROM teacher_tasks x
      WHERE x.cancelled_at IS NULL
        AND (${where.teacherId ?? null}::text IS NULL OR x.teacher_id = ${where.teacherId ?? null})
        AND (${where.taskId ?? null}::uuid IS NULL OR x.id = ${where.taskId ?? null}::uuid)
        AND EXISTS (
          SELECT 1 FROM teacher_task_students s JOIN teacher_student_links k
            ON k.teacher_id = x.teacher_id AND k.student_id = s.student_id AND k.status = 'accepted'
          WHERE s.task_id = x.id
            AND (${where.studentId ?? null}::text IS NULL OR s.student_id = ${where.studentId ?? null})
        )
      ORDER BY x.created_at DESC LIMIT ${TASK_LIMIT}
    ) t
    JOIN teacher_task_students ts ON ts.task_id = t.id
    JOIN teacher_student_links l
      ON l.teacher_id = t.teacher_id AND l.student_id = ts.student_id AND l.status = 'accepted'
    JOIN app_users u ON u.clerk_user_id = ts.student_id
    WHERE ${where.studentId ?? null}::text IS NULL OR ts.student_id = ${where.studentId ?? null}
    ORDER BY t.created_at DESC, u.real_name
  `.catch(noTable)) as Row[];
  const practice = rows.some((r) => r.kind === 'practice')
    ? await readPractice([...new Set(rows.filter((r) => r.kind === 'practice').map((r) => r.id))])
    : new Map<string, TaskAnswer[]>();
  const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);
  const names = tellApart(
    rows.map((r) => ({ id: r.studentId, name: r.studentName, username: r.username })),
  );
  return rows.map(({ doneAt, repliedAt, ...r }) => {
    const task = {
      ...r,
      studentName: names.get(r.studentId)!,
      dueAt: iso(r.dueAt),
      createdAt: iso(r.createdAt)!,
    };
    return {
      ...task,
      progress: taskProgress(task, {
        doneAt,
        repliedAt,
        answers: practice.get(`${r.id} ${r.studentId}`) ?? [],
      }),
    };
  });
}

async function readPractice(taskIds: string[]): Promise<Map<string, TaskAnswer[]>> {
  const rows = (await sql!`
    SELECT ts.task_id::text AS id, ts.student_id AS "studentId",
           jsonb_agg(jsonb_build_object('correct', a->'correct', 'ungraded', a->'ungraded',
             'step', a->'step') ORDER BY p.created_at, n) AS answers
    FROM teacher_task_students ts
    JOIN practice_sessions p ON p.id = ANY(ts.session_ids) AND p.user_id = ts.student_id,
      jsonb_array_elements(CASE WHEN jsonb_typeof(p.attempt_log) = 'array'
        THEN p.attempt_log ELSE '[]' END) WITH ORDINALITY AS log(a, n)
    WHERE ts.task_id = ANY(${taskIds}::uuid[])
    GROUP BY 1, 2
  `.catch(noTable)) as Array<{
    id: string;
    studentId: string;
    answers: TaskAnswer[];
  }>;
  return new Map(rows.map((r) => [`${r.id} ${r.studentId}`, r.answers]));
}

/** All tasks the teacher gave, or one of them, with a row for each student. */
export const tasksOfTeacher = (teacherId: string, taskId?: string) =>
  readTasks({ teacherId, taskId });

export const tasksOfStudent = (studentId: string, taskId?: string) =>
  readTasks({ studentId, taskId });

export async function cancelTask(teacherId: string, taskId: string): Promise<boolean> {
  if (!isUuid(taskId)) return false;
  const rows = await requireSql()`
    UPDATE teacher_tasks SET cancelled_at = NOW()
    WHERE id = ${taskId}::uuid AND teacher_id = ${teacherId} AND cancelled_at IS NULL
    RETURNING id
  `;
  return rows.length > 0;
}

/** The student's answer to an own-words task. They may correct it until the teacher replies. */
export async function sendTaskAnswer(
  studentId: string,
  taskId: string,
  text: string,
): Promise<boolean> {
  if (!isUuid(taskId)) return false;
  const rows = (await requireSql()`
    UPDATE teacher_task_students ts SET answer = ${text}, done_at = NOW()
    FROM teacher_tasks t, teacher_student_links l, app_users u
    WHERE ts.task_id = ${taskId}::uuid AND ts.student_id = ${studentId} AND ts.replied_at IS NULL
      AND t.id = ts.task_id AND t.kind = 'own' AND t.cancelled_at IS NULL
      AND l.teacher_id = t.teacher_id AND l.student_id = ts.student_id AND l.status = 'accepted'
      AND u.clerk_user_id = ts.student_id
    RETURNING t.teacher_id, t.title, u.real_name
  `) as Array<{ teacher_id: string; title: string | null; real_name: string }>;
  const row = rows[0];
  if (!row) return false;
  await createNotification({
    userId: row.teacher_id,
    kind: 'task_answer',
    title: `תשובה חדשה למשימה: ${row.real_name}`,
    body: (row.title ?? '').slice(0, 240),
    payload: { task_id: taskId, student_id: studentId },
    href: `/educator/tasks/${taskId}`,
  }).catch(() => null);
  return true;
}

export async function replyToTask(
  teacherId: string,
  taskId: string,
  studentId: string,
  text: string,
  /** The answer the teacher read. A newer one is not replied to unseen. */
  seen: string,
): Promise<boolean> {
  if (!isUuid(taskId)) return false;
  const rows = await requireSql()`
    UPDATE teacher_task_students ts SET reply = ${text}, replied_at = NOW()
    FROM teacher_tasks t, teacher_student_links l
    WHERE ts.task_id = ${taskId}::uuid AND ts.student_id = ${studentId} AND ts.done_at IS NOT NULL
      AND ts.answer = ${seen}
      AND t.id = ts.task_id AND t.teacher_id = ${teacherId} AND t.kind = 'own'
      AND t.cancelled_at IS NULL
      AND l.teacher_id = t.teacher_id AND l.student_id = ts.student_id AND l.status = 'accepted'
    RETURNING ts.task_id
  `;
  if (rows.length === 0) return false;
  await createNotification({
    userId: studentId,
    kind: 'task_reply',
    title: 'תגובה חדשה מהמורה על המשימה שלך',
    body: text.slice(0, 240),
    payload: { task_id: taskId },
    href: `/app/tasks/${taskId}`,
  }).catch(() => null);
  return true;
}

/** Remembers which practice belongs to the task, so its answers count. */
export async function linkPractice(
  studentId: string,
  taskId: string,
  sessionId: string,
): Promise<void> {
  await requireSql()`
    UPDATE teacher_task_students SET session_ids = array_append(session_ids, ${sessionId}::uuid)
    WHERE task_id = ${taskId}::uuid AND student_id = ${studentId}
  `;
}
