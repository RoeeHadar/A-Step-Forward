import { auth } from '@clerk/nextjs/server';
import { getMockExamHistory } from '@/lib/neon-db';
import { withRouteErrorGuard } from '@/lib/api-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handleGET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const items = await getMockExamHistory(userId, 5);
  return Response.json({ items });
}
export const GET = withRouteErrorGuard('[api/quiz/mock-exam/history] GET failed', handleGET);