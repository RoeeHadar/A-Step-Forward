/**
 * POST /api/practice/preferences — the student corrects how they like to learn.
 *
 * Body: `{ style?, attention_minutes? }`. Same fields and values as sign-up.
 */
import { auth } from '@clerk/nextjs/server';
import { neon, neonConfig } from '@neondatabase/serverless';
import { loggableError } from '@/lib/loggable-error';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

neonConfig.fetchConnectionCache = true;
const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

const STYLES = ['theory_first', 'practice_first', 'mixed'];
const MINUTES = [20, 45, 90];

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const style = STYLES.includes(body.style as string) ? (body.style as string) : null;
  const minutes = MINUTES.includes(body.attention_minutes as number)
    ? (body.attention_minutes as number)
    : null;
  if (!style && !minutes) return Response.json({ error: 'nothing_to_change' }, { status: 400 });
  if (!sql) return Response.json({ error: 'unavailable' }, { status: 503 });

  try {
    const rows = await sql`
      UPDATE learner_profiles SET
        preferred_style = COALESCE(${style}::text, preferred_style),
        attention_span = COALESCE(${minutes}::int, attention_span),
        personality_profile = CASE WHEN ${minutes}::int IS NULL THEN personality_profile
          ELSE COALESCE(personality_profile, '{}'::jsonb)
               || jsonb_build_object('attention_span_min', ${minutes}::int) END,
        updated_at = NOW()
      WHERE learner_id = ${userId}
      RETURNING learner_id
    `;
    if (rows.length === 0) return Response.json({ error: 'no_profile' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    logger.warn('[practice/preferences] not saved', {
      err: loggableError(err),
    });
    return Response.json({ error: 'not_saved' }, { status: 503 });
  }
}
