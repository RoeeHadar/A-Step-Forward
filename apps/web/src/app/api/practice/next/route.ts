/**
 * POST /api/practice/next — the next question, or the end after the planned number.
 * Before the current one was submitted or given up, it returns that one again.
 */
import { auth } from '@clerk/nextjs/server';
import { sessionDone } from '@/lib/practice-plan';
import { servePracticeItem } from '@/lib/practice-queue';
import {
  getPracticeSessionForLearner,
  toPracticeSessionPublic,
  updatePracticeSession,
} from '@/lib/practice-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const sessionId = typeof body.session_id === 'string' ? body.session_id : '';
  if (!sessionId) {
    return Response.json({ error: 'session_id required' }, { status: 400 });
  }

  const session = await getPracticeSessionForLearner(userId, sessionId);
  if (!session) {
    return Response.json({ error: 'session_not_found' }, { status: 404 });
  }
  if (session.status === 'ended') {
    return Response.json({
      session: toPracticeSessionPublic(session),
      ended: true,
    });
  }
  if (session.current_item && !session.current_graded) {
    // Not a new question: the last reply may have been lost on the way.
    return Response.json({
      session: toPracticeSessionPublic(session),
      ended: false,
    });
  }

  const served = sessionDone(session.goal_items, session.attempt_log)
    ? 'nothing_left'
    : await servePracticeItem(userId, session);
  if (served === 'conflict') {
    return Response.json({ error: 'session_conflict' }, { status: 409 });
  }
  if (served === 'nothing_left') {
    const ended = await updatePracticeSession(
      userId,
      sessionId,
      { status: 'ended', current_graded: true },
      session.version,
    );
    if (!ended) return Response.json({ error: 'session_conflict' }, { status: 409 });
    return Response.json({
      session: toPracticeSessionPublic(ended),
      ended: true,
    });
  }
  return Response.json({
    session: toPracticeSessionPublic(served),
    ended: false,
  });
}
