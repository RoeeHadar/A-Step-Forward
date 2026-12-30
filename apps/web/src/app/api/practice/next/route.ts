/**
 * POST /api/practice/next — the next question, or the end after the planned number.
 * Only after the current one was submitted or given up.
 */
import { auth } from '@clerk/nextjs/server';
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
    return Response.json(
      {
        error: 'submit_required',
        message: 'Submit or give up before loading the next item.',
      },
      { status: 409 },
    );
  }

  const served =
    session.attempted >= session.goal_items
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
