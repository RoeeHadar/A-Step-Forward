/** PUT and DELETE /api/educator/classes/:id: change or remove one of the teacher's classes. */
import { auth } from '@clerk/nextjs/server';
import { classRequest, readBody } from '@/lib/teacher-request';
import { deleteClass, saveClass } from '@/lib/teacher-tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ classId: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, classRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });
  const id = await saveClass({
    teacherId: userId,
    classId: (await params).classId,
    name: body.name,
    studentIds: body.student_ids,
  });
  return id ? Response.json({ id }) : Response.json({ error: 'not_found' }, { status: 404 });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const ok = await deleteClass(userId, (await params).classId);
  return ok ? Response.json({ ok }) : Response.json({ error: 'not_found' }, { status: 404 });
}
