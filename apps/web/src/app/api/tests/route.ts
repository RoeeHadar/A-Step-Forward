import { auth } from '@clerk/nextjs/server';
import { listTestAttempts } from '@/lib/test-attempts';
import { withRouteErrorGuard } from '@/lib/api-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handleGET() {
  const { userId } = await auth();
  if (!userId) return new Response('Unauthorized', { status: 401 });
  const items = await listTestAttempts(userId, 30);
  return Response.json({ items });
}
export const GET = withRouteErrorGuard('[api/tests] GET failed', handleGET);
