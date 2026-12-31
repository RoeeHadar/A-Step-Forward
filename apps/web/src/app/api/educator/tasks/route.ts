/** POST /api/educator/tasks: give a task to connected students. */
import { auth } from '@clerk/nextjs/server';
import { resolveLessonConceptId } from '@/lib/lesson-concept-resolve';
import { isConceptInLessonIndex } from '@/lib/lesson-index';
import { topicHasPractice } from '@/lib/practice-queue';
import { loadClassPictures } from '@/lib/student-picture-load';
import { readBody, taskRequest } from '@/lib/teacher-request';
import { createTask } from '@/lib/teacher-tools';
import { listTeacherStudents } from '@/lib/social-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, taskRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });

  const linked = new Set((await listTeacherStudents(userId)).map((s) => s.clerk_user_id));
  const students = body.student_ids.filter((id) => linked.has(id));
  if (students.length === 0) return Response.json({ error: 'no_students' }, { status: 403 });

  const own = body.kind === 'own';
  const conceptId = own ? null : body.concept_id!;
  if (conceptId && !isConceptInLessonIndex(resolveLessonConceptId(conceptId))) {
    return Response.json({ error: 'unknown_topic' }, { status: 400 });
  }
  if (conceptId && body.kind === 'practice') {
    // A student must not get a task that runs out of questions.
    const pictures = [...(await loadClassPictures(students)).values()];
    const groups = [...new Set(pictures.map((p) => p.picture.pointsGroup))];
    const ok = await Promise.all(groups.map((g) => topicHasPractice(conceptId, g, body.items!)));
    if (ok.includes(false)) return Response.json({ error: 'no_questions' }, { status: 409 });
  }

  const made = await createTask(
    userId,
    students,
    {
      kind: body.kind,
      conceptId,
      items: body.kind === 'practice' ? body.items! : null,
      title: own ? body.title! : null,
      note: body.note || null,
      dueAt: body.due_at ?? null,
    },
    body.id,
  );
  if (!made) return Response.json({ error: 'no_students' }, { status: 403 });
  return Response.json({ id: made.id, students: made.studentIds.length });
}
