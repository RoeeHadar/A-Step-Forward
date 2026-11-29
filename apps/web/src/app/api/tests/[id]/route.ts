import { auth } from '@clerk/nextjs/server';
import { getTestAttempt } from '@/lib/test-attempts';
import { withRouteErrorGuard } from '@/lib/api-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handleGET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return new Response('Unauthorized', { status: 401 });
  const { id } = await params;
  const attempt = await getTestAttempt(userId, id);
  if (!attempt) return Response.json({ error: 'not_found' }, { status: 404 });
  return Response.json({ attempt });
}
export const GET = withRouteErrorGuard('[api/tests/[id]] GET failed', handleGET);
