/** PUT sets the way a teacher suggests for a student, with what they saw. DELETE takes it back. */
import { auth } from '@clerk/nextjs/server';
import { setTeacherWay } from '@/lib/student-ways-load';
import { readBody, wayRequest } from '@/lib/teacher-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ studentId: string }> };
const answer = (ok: boolean) =>
  ok ? Response.json({ ok }) : Response.json({ error: 'not_found' }, { status: 404 });

export async function PUT(req: Request, { params }: Context) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, wayRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });
  return answer(await setTeacherWay(userId, (await params).studentId, body.way, body.reason));
}

export async function DELETE(_: Request, { params }: Context) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  return answer(await setTeacherWay(userId, (await params).studentId, null, ''));
}
