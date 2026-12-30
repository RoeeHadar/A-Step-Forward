/**
 * POST /api/practice/hint — the next step of the solution, then the worked example.
 * Never the final answer.
 */
import { auth } from '@clerk/nextjs/server';
import { hintCount } from '@/lib/practice-arena';
import {
  getPracticeSessionForLearner,
  toPracticeSessionPublic,
  updatePracticeSession,
} from '@/lib/practice-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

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
  if (!session || session.status !== 'active' || !session.current_item) {
    return Response.json({ error: 'session_not_found' }, { status: 404 });
  }
  if (session.current_graded) {
    return Response.json({ error: 'already_submitted' }, { status: 409 });
  }

  const nextStep = Math.min(hintCount(session.current_item), session.hint_step + 1);
  if (nextStep === session.hint_step) {
    return Response.json({
      session: toPracticeSessionPublic(session),
    });
  }

  const updated = await updatePracticeSession(
    userId,
    sessionId,
    {
      hint_step: nextStep,
      hints_used: session.hints_used + 1,
    },
    session.version,
  );
  if (!updated) {
    return Response.json({ error: 'session_conflict' }, { status: 409 });
  }

  return Response.json({
    session: toPracticeSessionPublic(updated),
  });
}
