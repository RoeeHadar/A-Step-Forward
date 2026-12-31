/** POST /api/educator/classes: make a class from connected students. */
import { auth } from '@clerk/nextjs/server';
import { classRequest, readBody } from '@/lib/teacher-request';
import { saveClass } from '@/lib/teacher-tools';
import { getAppUser } from '@/lib/social-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, classRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });
  if ((await getAppUser(userId))?.role !== 'educator') {
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  }
  const id = await saveClass({
    teacherId: userId,
    name: body.name,
    studentIds: body.student_ids,
  });
  return Response.json({ id });
}
