/**
 * POST /api/lessons/answer — the first answer on a lesson screen, after the
 * student picked how to see the idea. Body: `{ lesson_id, screen, view, right }`.
 */
import { auth } from '@clerk/nextjs/server';
import { isConceptInLessonIndex } from '@/lib/lesson-index';
import { loggableError } from '@/lib/loggable-error';
import { logger } from '@/lib/logger';
import { WAYS } from '@/lib/student-ways';
import { recordWays } from '@/lib/student-ways-load';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const { lesson_id: lesson, screen, right } = body;
  const way = WAYS.find((w) => w === body.view);
  if (
    typeof lesson !== 'string' ||
    !isConceptInLessonIndex(lesson) ||
    !Number.isInteger(screen) ||
    (screen as number) < 0 ||
    (screen as number) > 99 ||
    typeof right !== 'boolean' ||
    !way
  ) {
    return Response.json({ error: 'bad_answer' }, { status: 400 });
  }
  try {
    await recordWays(userId, [
      {
        key: `lesson:${lesson}:${screen}`,
        kind: 'understand',
        way,
        conceptId: lesson,
        correct: right,
      },
    ]);
    return Response.json({ ok: true });
  } catch (err) {
    logger.warn('[lessons/answer] not saved', { err: loggableError(err) });
    return Response.json({ error: 'not_saved' }, { status: 503 });
  }
}
