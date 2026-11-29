import { auth } from '@clerk/nextjs/server';
import { getAuthContext } from '@/lib/auth';
import {
  dbConfigured,
  getDashboardSnapshot,
  mapDashboardSnapshotToLearnerDashboard,
  NeonQueryFailedError,
} from '@/lib/neon-db';
import { withRouteErrorGuard, serviceUnavailableResponse } from '@/lib/api-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Learner dashboard JSON from Neon — same source as server-rendered pages. */
async function handleGET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const ctx = await getAuthContext();
  if (!ctx) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  if (!dbConfigured) {
    return serviceUnavailableResponse('[api/dashboard] GET', 'DATABASE_URL not configured');
  }

  try {
    const snap = await getDashboardSnapshot(ctx.learnerId);
    return Response.json(mapDashboardSnapshotToLearnerDashboard(snap));
  } catch (err) {
    if (err instanceof NeonQueryFailedError) {
      return Response.json({ error: 'Dashboard data temporarily unavailable' }, { status: 503 });
    }
    throw err;
  }
}
export const GET = withRouteErrorGuard('[api/dashboard] GET failed', handleGET);
