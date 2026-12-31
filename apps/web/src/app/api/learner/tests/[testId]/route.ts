/** POST /api/learner/tests/:id: start a test from the teacher, keep answers, hand it in. */
import { auth } from '@clerk/nextjs/server';
import { loggableError } from '@/lib/loggable-error';
import { logger } from '@/lib/logger';
import { readBody, solveRequest } from '@/lib/teacher-request';
import { saveAnswers, startTest } from '@/lib/teacher-tests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ testId: string }> }) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, solveRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });
  const { testId } = await params;
  let ok: boolean;
  try {
    ok =
      body.action === 'start'
        ? await startTest(userId, testId)
        : await saveAnswers(userId, testId, body.answers, body.action === 'submit');
  } catch (err) {
    // Uncaught, the server would log the error whole, and it can quote the answer.
    logger.error('[teacher-tests] a student’s step failed', { err: loggableError(err) });
    return Response.json({ error: 'failed' }, { status: 500 });
  }
  return ok ? Response.json({ ok }) : Response.json({ error: 'closed' }, { status: 409 });
}
