import { auth } from '@clerk/nextjs/server';
import { appendLearnerPersonaLine, dbConfigured } from '@/lib/neon-db';
import {
  assertTeacherOfStudent,
  createNotification,
  writeTeacherAudit,
} from '@/lib/social-db';
import { perTopicFromItemScores } from '@/lib/process-grader';
import {
  getTestAttempt,
  teacherUpdateTestAttempt,
  type TestAttemptItemFeedback,
} from '@/lib/test-attempts';
import { syncGateAfterTeacherOverride } from '@/lib/teacher-gate-sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The question's points. A new share is turned into points, to the half point. */
function pointsFor(
  item: TestAttemptItemFeedback | undefined,
  old: number | undefined,
  share: number | undefined,
) {
  if (typeof item?.points_available !== 'number') return {};
  const { points_available, points_earned } = item;
  return {
    points_available,
    points_earned:
      typeof share === 'number' && share !== old
        ? Math.round(share * points_available * 2) / 2
        : points_earned,
  };
}

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!dbConfigured) return Response.json({ error: 'DB unavailable' }, { status: 503 });

  let body: {
    student_id?: string;
    attempt_id?: string;
    feedback?: string;
    score?: number;
    passed?: boolean;
    reason?: string;
    reopen?: boolean;
    item_feedback?: Record<
      string,
      {
        strengths?: string;
        next_fix?: string;
        logic?: string;
        process_score?: number;
        status?: string;
        teacher_note?: string;
      }
    >;
    item_scores?: Record<string, number>;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!body.student_id || !body.attempt_id) {
    return Response.json({ error: 'student_id and attempt_id required' }, { status: 400 });
  }
  const reason = (body.reason ?? body.feedback ?? '').trim();
  if (reason.length < 2) {
    return Response.json({ error: 'Reason/feedback required' }, { status: 400 });
  }

  const okLink = await assertTeacherOfStudent(userId, body.student_id);
  if (!okLink) return Response.json({ error: 'Forbidden' }, { status: 403 });

  const before = await getTestAttempt(body.student_id, body.attempt_id, {
    forEducator: true,
  });

  const reopen = Boolean(body.reopen);
  const passed = typeof body.passed === 'boolean' ? body.passed : null;
  const score = typeof body.score === 'number' ? body.score : null;

  const itemFeedbackPatch =
    body.item_feedback && typeof body.item_feedback === 'object'
      ? Object.fromEntries(
          Object.entries(body.item_feedback).map(([id, fb]) => [
            id,
            {
              item_id: id,
              status: (fb.status ?? 'graded') as string,
              strengths: fb.strengths,
              next_fix: fb.next_fix,
              logic: fb.logic,
              process_score:
                typeof fb.process_score === 'number'
                  ? fb.process_score
                  : typeof body.item_scores?.[id] === 'number'
                    ? body.item_scores[id]
                    : before?.item_feedback[id]?.process_score,
              // The rest of the old check goes: this one replaces it.
              teacher_note: fb.teacher_note ?? before?.item_feedback[id]?.teacher_note,
              ...pointsFor(
                before?.item_feedback[id],
                before?.item_scores[id],
                body.item_scores?.[id],
              ),
            },
          ]),
        )
      : null;

  // The student picture reads topics from here, for a test the teacher wrote.
  const perTopic =
    before?.kind === 'teacher_test' && body.item_scores
      ? perTopicFromItemScores(
          before.questions.filter((q) => q.topic),
          { ...before.item_scores, ...body.item_scores },
        )
      : null;

  const ok = await teacherUpdateTestAttempt({
    learnerId: body.student_id,
    attemptId: body.attempt_id,
    feedbackText: body.feedback ?? reason,
    score,
    passed,
    reopen,
    itemFeedback: itemFeedbackPatch,
    itemScores: body.item_scores ?? null,
    perTopic,
  });
  if (!ok) return Response.json({ error: 'Update failed' }, { status: 500 });

  const gateSync =
    before && (reopen || passed !== null)
      ? await syncGateAfterTeacherOverride({
          learnerId: body.student_id,
          attemptId: body.attempt_id,
          kind: before.kind,
          planId: before.plan_id,
          weekNum: before.week_num,
          passed,
          reopen,
        })
      : { advanced: false, revoked: false };

  await writeTeacherAudit({
    teacherId: userId,
    studentId: body.student_id,
    action: reopen ? 'test_reopen' : 'test_grade',
    reason,
    payload: {
      attempt_id: body.attempt_id,
      score: score,
      passed,
      reopen,
      gate_advanced: gateSync.advanced,
      gate_revoked: gateSync.revoked,
    },
  });

  await createNotification({
    userId: body.student_id,
    kind: reopen ? 'test_reopened' : 'test_checked',
    title: reopen ? 'המורה פתח מבחן מחדש' : 'המורה עדכן את בדיקת המבחן',
    body: reason.slice(0, 240),
    payload: { attempt_id: body.attempt_id, teacher_id: userId },
    href: `/app/tests/${body.attempt_id}`,
  });

  await appendLearnerPersonaLine(
    body.student_id,
    'תצפיות אחרונות',
    reopen
      ? `המורה פתח מבחן מחדש: ${reason.slice(0, 180)}`
      : `המורה עדכן בדיקת מבחן: ${reason.slice(0, 180)}`,
  ).catch(() => null);

  return Response.json({ ok: true, gate: gateSync });
}
