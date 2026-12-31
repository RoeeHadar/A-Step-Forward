/** POST /api/educator/tests: a draft, filled from the site's own questions. */
import { auth } from '@clerk/nextjs/server';
import { listTeacherStudents } from '@/lib/social-db';
import { loadClassPictures } from '@/lib/student-picture-load';
import { readBody, testRequest } from '@/lib/teacher-request';
import type { TestSetup } from '@/lib/teacher-test';
import { questionsTaken, standingOn } from '@/lib/teacher-test-students';
import { pickSiteQuestions } from '@/lib/teacher-test-writer';
import { createTest, defaultTitle, type Sheets } from '@/lib/teacher-tests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** About 20 minutes for a full question, as the exams have it. */
const questionsFor = (minutes: number) => Math.max(1, Math.min(5, Math.round(minutes / 22)));

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, testRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });

  const linked = new Set((await listTeacherStudents(userId)).map((s) => s.clerk_user_id));
  const students = [...new Set(body.student_ids)].filter((id) => linked.has(id));
  if (students.length === 0) return Response.json({ error: 'no_students' }, { status: 403 });

  const setup: TestSetup = {
    // Their own versions come from the site's questions, and one text has none.
    perStudent: body.per_student && !body.material && students.length > 1,
    topics: body.material ? [] : body.topics,
    material: body.material,
    level: body.level,
    group: body.group,
    wanted: questionsFor(body.minutes),
    lang: body.lang,
  };
  const taken = await questionsTaken(students);
  const sheets: Sheets = { shared: [], own: {} };
  if (setup.perStudent) {
    const pictures = await loadClassPictures(students);
    for (const id of students) {
      const picture = pictures.get(id)?.picture;
      sheets.own[id] = pickSiteQuestions({
        setup,
        count: setup.wanted,
        known: taken.get(id) ?? [],
        standing: standingOn(picture),
        group: picture?.pointsGroup ?? setup.group,
        seed: body.id + id,
      });
    }
  } else {
    sheets.shared = pickSiteQuestions({
      setup,
      count: setup.wanted,
      known: [...taken.values()].flat(),
      seed: body.id,
    });
  }
  const ok = await createTest(
    userId,
    body.id,
    {
      title: defaultTitle(setup),
      note: body.note || null,
      minutes: body.minutes,
      dueAt: body.due_at,
      setup,
    },
    students,
    sheets,
  );
  if (!ok) return Response.json({ error: 'no_students' }, { status: 403 });
  return Response.json({ id: body.id });
}
