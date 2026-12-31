/**
 * POST /api/lessons/complete
 *
 * Records baseline mastery when a learner marks a lesson as read/complete.
 * Uses the thin lesson-complete module (no neon-db / kg-data import).
 */
import { auth } from '@clerk/nextjs/server';
import { markLessonCompleteThin } from '@/lib/lesson-complete';
import { loggableError } from '@/lib/loggable-error';
import { finishLessonTasks } from '@/lib/teacher-lesson-done';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { concept_id?: string; lesson_id?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const conceptId = body.concept_id?.trim();
  if (!conceptId) {
    return Response.json({ error: 'concept_id is required' }, { status: 400 });
  }

  try {
    const result = await markLessonCompleteThin(userId, conceptId);
    await finishLessonTasks(userId, conceptId).catch((err) =>
      console.warn('[lessons/complete] teacher task not updated', loggableError(err)),
    );
    return Response.json({
      success: true,
      new_mastery: result.new_mastery,
      week_completed: result.week_completed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal error';
    return Response.json({ error: message }, { status: 500 });
  }
}
