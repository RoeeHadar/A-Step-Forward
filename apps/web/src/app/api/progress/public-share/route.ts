import { getVisibleShareStats } from '@/lib/share-access';
import { withRouteErrorGuard } from '@/lib/api-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handleGET(req: Request) {
  const url = new URL(req.url);
  const userId = url.searchParams.get('userId')?.trim();
  if (!userId) {
    return Response.json({ error: 'userId required' }, { status: 400 });
  }

  // AS-204: same gate as /u/[username] and the share page; not allowed = 404, exactly like an unknown id.
  const stats = await getVisibleShareStats(userId);
  if (!stats) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }

  return Response.json(stats);
}
export const GET = withRouteErrorGuard('[api/progress/public-share] GET failed', handleGET);
