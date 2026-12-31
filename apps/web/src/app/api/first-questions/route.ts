/**
 * POST /api/first-questions — a few questions before the site knows the student.
 *
 * `{ strong, weak }` gives the two explanations to read. With `ideas`, `clearer`
 * and `solve` as well, it saves the answers. The reply never says what they
 * showed: the student is not told how the site thinks they learn.
 */
import { auth } from '@clerk/nextjs/server';
import { eventsFrom, explanationsFor, type Area, type Given } from '@/lib/first-questions';
import { AREAS, CLEARER, SOLVE_QUESTIONS } from '@/lib/first-questions-text';
import { loggableError } from '@/lib/loggable-error';
import { logger } from '@/lib/logger';
import { recordWays } from '@/lib/student-ways-load';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const isArea = (v: unknown): v is Area =>
  v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) < AREAS.length);
const isGiven = (v: unknown): v is Given =>
  v === null || Number.isInteger(v) || (typeof v === 'string' && v.length <= 60);
const areGiven = (v: unknown, count: number): v is Given[] =>
  Array.isArray(v) && v.length === count && v.every(isGiven);

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const { strong, weak, ideas, solve } = body;
  if (!isArea(strong) || !isArea(weak)) {
    return Response.json({ error: 'bad_answers' }, { status: 400 });
  }
  if (ideas === undefined) return Response.json({ explanations: explanationsFor({ strong, weak }) });

  const clearer = CLEARER.find((c) => c.id === body.clearer)?.id;
  if (!clearer || !areGiven(ideas, 2) || !areGiven(solve, SOLVE_QUESTIONS.length)) {
    return Response.json({ error: 'bad_answers' }, { status: 400 });
  }
  try {
    await recordWays(userId, eventsFrom({ strong, weak, ideas, clearer, solve }));
    return Response.json({ ok: true });
  } catch (err) {
    logger.warn('[first-questions] not saved', { err: loggableError(err) });
    return Response.json({ error: 'not_saved' }, { status: 503 });
  }
}
