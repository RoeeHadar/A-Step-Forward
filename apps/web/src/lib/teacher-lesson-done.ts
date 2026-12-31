/** Kept apart from teacher-tools.ts so that marking a lesson as read stays a light call. */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { resolveLessonConceptId } from '@/lib/lesson-concept-resolve';

neonConfig.fetchConnectionCache = true;

/** `limits__5pt` is the 5-unit lesson of `limits`. */
const topicOf = (id: string) => resolveLessonConceptId(id.trim().replace(/__\w+$/, ''));

/** A lesson the student marked as read finishes the tasks that asked for it. */
export async function finishLessonTasks(studentId: string, conceptId: string): Promise<void> {
  const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
  if (!url) return;
  const sql = neon(url);
  const open = (await sql`
    SELECT t.id::text AS id, t.concept_id
    FROM teacher_task_students s JOIN teacher_tasks t ON t.id = s.task_id
    WHERE s.student_id = ${studentId} AND s.done_at IS NULL
      AND t.kind = 'lesson' AND t.cancelled_at IS NULL
  `) as Array<{ id: string; concept_id: string }>;
  const done = open.filter((t) => topicOf(t.concept_id) === topicOf(conceptId)).map((t) => t.id);
  if (done.length === 0) return;
  await sql`
    UPDATE teacher_task_students SET done_at = NOW()
    WHERE student_id = ${studentId} AND task_id = ANY(${done}::uuid[]) AND done_at IS NULL
  `;
}
