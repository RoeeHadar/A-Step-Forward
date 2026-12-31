/** POST replies to one student's answer; DELETE takes the task back from everyone. */
import { auth } from '@clerk/nextjs/server';
import { readBody, replyRequest } from '@/lib/teacher-request';
import { cancelTask, replyToTask } from '@/lib/teacher-tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ taskId: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, replyRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });
  const ok = await replyToTask(
    userId,
    (await params).taskId,
    body.student_id,
    body.text,
    body.answer,
  );
  return ok ? Response.json({ ok }) : Response.json({ error: 'not_found' }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const ok = await cancelTask(userId, (await params).taskId);
  return ok ? Response.json({ ok }) : Response.json({ error: 'not_found' }, { status: 404 });
}
