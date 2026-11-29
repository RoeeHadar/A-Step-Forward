import { auth } from '@clerk/nextjs/server';
import { appendLearnerPersonaLine, dbConfigured } from '@/lib/neon-db';
import {
  assertTeacherOfStudent,
  createNotification,
  writeTeacherAudit,
} from '@/lib/social-db';
import { getTestAttempt, teacherUpdateTestAttempt } from '@/lib/test-attempts';
import { syncGateAfterTeacherOverride } from '@/lib/teacher-gate-sync';
import { withRouteErrorGuard } from '@/lib/api-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handlePOST(req: Request) {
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
                    : undefined,
            },
          ]),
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
      : { advanced: false, revoked: false, queued: false };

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
      // AS-138: a reopen queued behind an earlier active week (AS-137) is not active yet
      gate_queued: gateSync.queued,
    },
  });

  // AS-140: a reopen queued behind an earlier active week is not open for the learner
  // yet (the week is still 'upcoming'), so no 'test reopened' notice; there is no
  // queued/scheduled template. A teacher fail keeps its 'test checked' notice.
  if (!(reopen && gateSync.queued)) {
    await createNotification({
      userId: body.student_id,
      kind: reopen ? 'test_reopened' : 'test_checked',
      title: reopen ? 'המבחן נפתח מחדש על ידי המורה' : 'בדיקת המבחן עודכנה על ידי המורה',
      body: reason.slice(0, 240),
      payload: { attempt_id: body.attempt_id, teacher_id: userId },
      href: `/app/tests/${body.attempt_id}`,
    });
  }

  await appendLearnerPersonaLine(
    body.student_id,
    'תצפיות אחרונות',
    reopen
      ? `המבחן נפתח מחדש על ידי המורה: ${reason.slice(0, 180)}`
      : `בדיקת המבחן עודכנה על ידי המורה: ${reason.slice(0, 180)}`,
  ).catch(() => null);

  return Response.json({ ok: true, gate: gateSync });
}
export const POST = withRouteErrorGuard('[api/educator/test-grade] POST failed', handlePOST);
