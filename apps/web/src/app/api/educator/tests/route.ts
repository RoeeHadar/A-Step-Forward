/** POST /api/educator/tests: a draft, filled with the ready questions the site has. */
import { auth } from '@clerk/nextjs/server';
import { listTeacherStudents } from '@/lib/social-db';
import { loadClassPictures } from '@/lib/student-picture-load';
import { readBody, testRequest } from '@/lib/teacher-request';
import { slotsOf, type TestQuestion, type TestSetup } from '@/lib/teacher-test';
import { bankQuestion, type Known } from '@/lib/teacher-test-bank';
import {
  lessonQuestionsFor,
  levelFor,
  questionsTaken,
  standingOn,
} from '@/lib/teacher-test-students';
import { createTest, defaultTitle, type Sheets } from '@/lib/teacher-tests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(req, testRequest);
  if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });

  const linked = new Set((await listTeacherStudents(userId)).map((s) => s.clerk_user_id));
  const students = [...new Set(body.student_ids)].filter((id) => linked.has(id));
  // None asked for: a test on paper.
  if (body.student_ids.length > 0 && students.length === 0)
    return Response.json({ error: 'no_students' }, { status: 403 });

  const setup: TestSetup = {
    // Their own versions come from the site's questions, and one text has none.
    perStudent: body.per_student && !body.material && students.length > 1,
    topics: body.material ? [] : body.topics,
    material: body.material,
    group: body.group,
    lines: body.lines,
    lang: body.lang,
  };
  const asks = slotsOf(setup);
  const topics = asks.flatMap((a) => a.topic ?? []);
  const [taken, lessons] = await Promise.all([
    questionsTaken(students),
    lessonQuestionsFor(topics, setup.group),
  ]);
  const fill = (known: Known[], seed: string, one?: ReturnType<typeof standingOn>) => {
    const made: TestQuestion[] = [];
    for (const ask of asks) {
      const q = bankQuestion({
        ask: one ? { ...ask, level: levelFor(one, ask.topic) } : ask,
        lang: setup.lang,
        group: setup.group,
        known: [...known, ...made],
        lessons,
        seed: `${seed}${ask.slot}`,
      });
      if (q) made.push(q);
    }
    return made;
  };
  const sheets: Sheets = { shared: [], own: {} };
  if (setup.perStudent) {
    const pictures = await loadClassPictures(students);
    for (const id of students) {
      sheets.own[id] = fill(
        taken.get(id) ?? [],
        body.id + id,
        standingOn(pictures.get(id)?.picture),
      );
    }
  } else {
    sheets.shared = fill([...taken.values()].flat(), body.id);
  }
  const ok = await createTest(
    userId,
    body.id,
    {
      title: defaultTitle(setup),
      note: body.note || null,
      minutes: body.minutes,
      dueAt: students.length > 0 ? body.due_at : null,
      setup,
    },
    students,
    sheets,
  );
  if (!ok) return Response.json({ error: 'no_students' }, { status: 403 });
  return Response.json({ id: body.id });
}
