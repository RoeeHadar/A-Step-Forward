/** POST /api/learner/tasks/:id: the student's answer to a task in the teacher's own words. */
import { auth } from '@clerk/nextjs/server';
import { answerRequest, readBody } from '@/lib/teacher-request';
import { sendTaskAnswer } from '@/lib/teacher-tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, answerRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });
  const ok = await sendTaskAnswer(userId, (await params).taskId, body.text);
  return ok ? Response.json({ ok }) : Response.json({ error: 'not_found' }, { status: 404 });
}
