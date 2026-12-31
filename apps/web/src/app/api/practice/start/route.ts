/**
 * POST /api/practice/start — open a session and its first question.
 *
 * Body: `{ concept_id?, items?, task_id? }`. A teacher's task brings its own topic
 * and goes on from the questions already answered. Without a topic the site chooses one, or
 * asks a new student four questions. There is no list to pick from (ADR-0013 v3).
 */
import { auth } from '@clerk/nextjs/server';
import { isConceptInLessonIndex } from '@/lib/lesson-index';
import { resolveLessonConceptId } from '@/lib/lesson-concept-resolve';
import { CHECK_ITEMS, minutesFor } from '@/lib/practice-plan';
import { loadPracticeHome, servePracticeItem } from '@/lib/practice-queue';
import { linkPractice, tasksOfStudent } from '@/lib/teacher-tools';
import {
  createPracticeSession,
  toPracticeSessionPublic,
  updatePracticeSession,
} from '@/lib/practice-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  let conceptId = typeof body.concept_id === 'string' ? body.concept_id.trim() : '';
  let items = [3, 6, 8].includes(body.items as number) ? (body.items as number) : 6;
  let check = false;

  const taskId = typeof body.task_id === 'string' ? body.task_id : '';
  if (taskId) {
    const task = (await tasksOfStudent(userId, taskId))[0];
    if (task?.kind !== 'practice' || !task.conceptId) {
      return Response.json({ error: 'unknown_task' }, { status: 404 });
    }
    conceptId = task.conceptId;
    // Finished already: the same amount again, as extra practice.
    items = task.items! - task.progress.answered || task.items!;
  }

  if (conceptId) {
    if (!isConceptInLessonIndex(resolveLessonConceptId(conceptId))) {
      return Response.json({ error: 'unknown_topic' }, { status: 400 });
    }
  } else {
    const { needsCheck, offers } = await loadPracticeHome(userId);
    if (needsCheck) {
      check = true;
      items = CHECK_ITEMS;
    } else if (offers) {
      conceptId = offers.main.conceptId;
      items = offers.main.items;
    } else {
      return Response.json({ error: 'no_goal' }, { status: 409 });
    }
  }

  const session = await createPracticeSession({
    learnerId: userId,
    conceptFilter: conceptId || null,
    goalItems: items,
    goalMinutes: minutesFor(items),
    queueMode: check ? 'check' : 'default',
  });
  if (!session) return Response.json({ error: 'session_create_failed' }, { status: 503 });

  const served = await servePracticeItem(userId, session);
  if (served === 'nothing_left') {
    // Leave no empty session in the history.
    await updatePracticeSession(
      userId,
      session.id,
      { status: 'ended', current_graded: true },
      session.version,
    );
    return Response.json({ error: 'no_questions' }, { status: 503 });
  }
  if (served === 'conflict') return Response.json({ error: 'session_conflict' }, { status: 409 });
  if (taskId) await linkPractice(userId, taskId, session.id);
  return Response.json(toPracticeSessionPublic(served));
}
