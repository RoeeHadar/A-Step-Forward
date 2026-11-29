import { auth } from '@clerk/nextjs/server';
import { getAuthContext } from '@/lib/auth';
import { dbConfigured, getMemoryTimelineFromNeon, NeonQueryFailedError } from '@/lib/neon-db';
import { withRouteErrorGuard, serviceUnavailableResponse } from '@/lib/api-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Memory timeline from Neon agent notes + shared persona. */
async function handleGET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await getAuthContext();
  if (!ctx) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  if (!dbConfigured) {
    return serviceUnavailableResponse('[api/memory] GET', 'DATABASE_URL not configured');
  }

  try {
    const data = await getMemoryTimelineFromNeon(ctx.learnerId);
    return Response.json(data);
  } catch (err) {
    if (err instanceof NeonQueryFailedError) {
      return Response.json({ error: 'Memory data temporarily unavailable' }, { status: 503 });
    }
    throw err;
  }
}
export const GET = withRouteErrorGuard('[api/memory] GET failed', handleGET);
