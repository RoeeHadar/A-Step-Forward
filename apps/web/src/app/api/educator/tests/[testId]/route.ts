/** One test of a teacher: PUT saves the draft, POST does one step, DELETE takes it back. */
import { auth } from '@clerk/nextjs/server';
import { withGradingSlot } from '@/lib/assessment-grading';
import { gradeOpenItemProcess } from '@/lib/process-grader';
import { loadClassPictures } from '@/lib/student-picture-load';
import { draftRequest, readBody, testAction } from '@/lib/teacher-request';
import {
  answerText,
  questionPoints,
  questionProblem,
  questionText,
  type Suggestion,
} from '@/lib/teacher-test';
import { questionsTaken, standingOn, topicChoices } from '@/lib/teacher-test-students';
import { pickSiteQuestions, verifyQuestion, writeQuestion } from '@/lib/teacher-test-writer';
import {
  cancelTest,
  moveDue,
  releaseTest,
  saveDraft,
  saveMarks,
  saveSuggestion,
  sendTest,
  testOfTeacher,
} from '@/lib/teacher-tests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Context = { params: Promise<{ testId: string }> };
const no = (error: string, status: number) => Response.json({ error }, { status });

export async function PUT(req: Request, { params }: Context) {
  const { userId } = await auth();
  if (!userId) return no('Unauthorized', 401);
  const body = await readBody(req, draftRequest);
  if (!body) return no('bad_request', 400);
  const ok = await saveDraft(
    userId,
    (await params).testId,
    { title: body.title, note: body.note || null, minutes: body.minutes, dueAt: body.due_at },
    { shared: body.shared, own: body.own },
  );
  return ok ? Response.json({ ok }) : no('not_found', 404);
}

export async function DELETE(_: Request, { params }: Context) {
  const { userId } = await auth();
  if (!userId) return no('Unauthorized', 401);
  const ok = await cancelTest(userId, (await params).testId);
  return ok ? Response.json({ ok }) : no('not_found', 404);
}

export async function POST(req: Request, { params }: Context) {
  const { userId } = await auth();
  if (!userId) return no('Unauthorized', 401);
  const body = await readBody(req, testAction);
  if (!body) return no('bad_request', 400);
  const test = await testOfTeacher(userId, (await params).testId);
  if (!test) return no('not_found', 404);

  switch (body.action) {
    case 'question': {
      if (test.sentAt) return no('sent', 409);
      const one = test.setup.perStudent ? body.student_id : null;
      const students = test.students.map((s) => s.studentId).filter((s) => !one || s === one);
      if (students.length === 0) return no('not_found', 404);
      const [taken, pictures] = await Promise.all([
        questionsTaken(students),
        loadClassPictures(students),
      ]);
      const picture = one ? pictures.get(one)?.picture : undefined;
      const group = picture?.pointsGroup ?? test.setup.group;
      const [found] = pickSiteQuestions({
        setup: test.setup,
        count: 1,
        known: [...body.known, ...[...taken.values()].flat()],
        ...(one ? { standing: standingOn(picture), group } : {}),
        seed: `${test.id}${one ?? ''}${body.known.length}`,
      });
      const question =
        found ??
        (await writeQuestion(
          { ...test.setup, group },
          body.known,
          topicChoices(pictures).map((t) => t.id),
        ));
      return question ? Response.json({ question }) : no('not_written', 503);
    }
    case 'verify':
      if (test.sentAt) return no('sent', 409);
      return Response.json({ checked: await verifyQuestion(body.question) });
    case 'send': {
      if (test.sentAt) return Response.json({ ok: true });
      const ready = test.students.every(
        (s) => s.questions.length > 0 && s.questions.every((q) => !questionProblem(q)),
      );
      if (!ready) return no('not_ready', 409);
      return (await sendTest(userId, test.id)) ? Response.json({ ok: true }) : no('not_found', 404);
    }
    case 'due':
      return (await moveDue(userId, test.id, body.due_at))
        ? Response.json({ ok: true })
        : no('not_found', 404);
    case 'suggest': {
      const student = test.students.find((s) => s.studentId === body.student_id);
      const q = student?.questions.find((x) => x.id === body.question_id);
      if (!student || !q || !['sent', 'checked'].includes(student.state)) {
        return no('not_found', 404);
      }
      const before = student.suggestions[q.id];
      if (before && !before.failed) return Response.json({ suggestion: before });
      const { lang } = test.setup;
      const graded = await withGradingSlot(() =>
        gradeOpenItemProcess({
          item_id: q.id,
          stem: questionText(q, lang),
          response: answerText(q, student.answers, lang),
          rubric: q.rubric,
          model_answer: q.solution,
          concept_id: q.topic,
          points_available: questionPoints(q),
          locale: lang,
        }),
      );
      if (!graded) return no('busy', 503);
      const suggestion: Suggestion = {
        points: Math.round(graded.points_earned * 2) / 2,
        good: graded.strengths,
        missing: graded.steps_skipped,
        why: graded.logic,
        next: graded.next_fix,
        ...(graded.status === 'graded' ? {} : { failed: true }),
      };
      await saveSuggestion(userId, test.id, student.studentId, q.id, suggestion);
      return Response.json({ suggestion });
    }
    case 'marks': {
      const student = test.students.find((s) => s.studentId === body.student_id);
      if (!student) return no('not_found', 404);
      const fits = student.questions.every((q) => {
        const mark = body.marks[q.id];
        return mark && mark.points <= questionPoints(q);
      });
      if (!fits || Object.keys(body.marks).length !== student.questions.length) {
        return no('bad_request', 400);
      }
      return (await saveMarks(userId, test.id, student.studentId, body.marks))
        ? Response.json({ ok: true })
        : no('closed', 409);
    }
    case 'release':
      return Response.json({ released: await releaseTest(userId, test.id) });
  }
}
