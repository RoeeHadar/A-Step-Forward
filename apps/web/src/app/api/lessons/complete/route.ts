/**
 * POST /api/lessons/complete
 *
 * Records baseline mastery when a learner marks a lesson as read/complete.
 * Uses the thin lesson-complete module (no neon-db / kg-data import).
 */
import { internalErrorResponse, withRouteErrorGuard } from '@/lib/api-error';
import { auth } from '@clerk/nextjs/server';
import { markLessonCompleteThin } from '@/lib/lesson-complete';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

async function handlePOST(req: Request) {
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
    return Response.json({
      success: true,
      new_mastery: result.new_mastery,
      week_completed: result.week_completed,
    });
  } catch (err) {
    return internalErrorResponse('[api/lessons/complete] failed', err);
  }
}
export const POST = withRouteErrorGuard('[api/lessons/complete] POST failed', handlePOST);
