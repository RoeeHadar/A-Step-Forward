import { redirect, notFound } from 'next/navigation';
import { Suspense } from 'react';
import { SiteHeader } from '@/components/site-header';
import { EducatorStudentWorkspace } from '@/components/educator-student-workspace';
import { getAuthContext, requireRole } from '@/lib/auth';
import { ensureIdentityComplete } from '@/lib/identity-gate';
import { assertTeacherOfStudent, getAppUser, listTeacherNotes } from '@/lib/social-db';
import { getCurrentPlan, getLearnerProfile, getProgressFromNeon } from '@/lib/neon-db';
import { loggableError } from '@/lib/loggable-error';
import { logger } from '@/lib/logger';
import { listTestAttempts } from '@/lib/test-attempts';
import { listPracticeSessionsForLearner } from '@/lib/practice-session';
import { checkedCount } from '@/lib/practice-arena';
import { topicNames } from '@/lib/student-picture';
import { loadStudentPicture } from '@/lib/student-picture-load';
import { loadStudentWays } from '@/lib/student-ways-load';
import { waysView } from '@/lib/teacher-ways-view';
import { taskRow } from '@/lib/teacher-task-row';
import { tasksOfTeacher } from '@/lib/teacher-tools';
import { pickConceptTitle, resolveConceptTitles } from '@/lib/concept-display-names';

export const dynamic = 'force-dynamic';

const share = (recent: boolean[]) => recent.filter(Boolean).length / recent.length;

export default async function EducatorStudentPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const { studentId } = await params;
  const auth = await getAuthContext();
  if (!auth) redirect('/sign-in');
  await ensureIdentityComplete(auth.userId, '/educator');
  try {
    requireRole(auth, ['educator', 'admin']);
  } catch {
    redirect('/app');
  }

  const ok = await assertTeacherOfStudent(auth.userId, studentId);
  if (!ok) notFound();

  const student = await getAppUser(studentId);
  if (!student) notFound();

  const [profile, plan, progress, picture, attempts, notes, practiceRows, tasks, ways] =
    await Promise.all([
      getLearnerProfile(studentId).catch(() => null),
      getCurrentPlan(studentId).catch(() => null),
      getProgressFromNeon(studentId).catch(() => null),
      loadStudentPicture(studentId),
      listTestAttempts(studentId, 40, { forEducator: true }).catch(() => []),
      listTeacherNotes(studentId).catch(() => []),
      listPracticeSessionsForLearner(studentId, 40).catch(() => []),
      tasksOfTeacher(auth.userId).catch(() => null),
      loadStudentWays([studentId])
        .then((all) => waysView(all.get(studentId)!))
        .catch((err) => {
          logger.error('[educator] how a student learns was not read', { err: loggableError(err) });
          return null;
        }),
    ]);

  const activeWeek = plan?.weeks.find((w) => w.status === 'active') ?? plan?.weeks[0];
  const planWeekConcepts = activeWeek?.concepts.map((c) => c.concept_id) ?? [];

  const planWeeks =
    plan?.weeks.map((w) => ({
      week_number: w.week_number,
      status: w.status,
      quiz_due_at: w.quiz_due_at ?? null,
      concepts: w.concepts.map((c) => ({
        concept_id: c.concept_id,
        name: c.name_he || c.name || c.concept_id,
        mastery: c.mastery ?? null,
      })),
    })) ?? [];

  const progressView = progress
    ? {
        streak_days: progress.streak.current_days,
        lessons_completed: progress.lessons_completed,
        avg_mastery: progress.avg_mastery,
        atoms_practiced: progress.atoms_practiced,
        total_minutes: progress.total_minutes,
        total_xp: progress.total_xp,
        level: progress.level,
        concepts: progress.concepts.slice(0, 40).map((c) => {
          const titles = resolveConceptTitles(c.concept_id, {
            title_en: c.concept_name,
            title_he: c.concept_name_he,
          });
          return {
            concept_id: c.concept_id,
            title: pickConceptTitle(titles, 'he'),
            score: c.current_score,
          };
        }),
        daily_activity: progress.daily_activity,
      }
    : null;

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
          <EducatorStudentWorkspace
            studentId={studentId}
            studentName={student.real_name}
            username={student.username}
            goal={profile?.goal ?? null}
            hoursPerWeek={profile?.hours_per_week ?? null}
            planWeeks={planWeeks}
            planWeekConcepts={planWeekConcepts}
            progress={progressView}
            topics={picture.concepts
              .filter((c) => c.recent.length > 0)
              .sort((a, b) => share(a.recent) - share(b.recent))
              .slice(0, 8)
              .map((c) => ({
                id: c.conceptId,
                name: topicNames(c.conceptId),
                recent: c.recent,
              }))}
            tasks={
              tasks
                ?.filter((t) => t.studentId === studentId)
                .slice(0, 8)
                .map(taskRow) ?? null
            }
            ways={ways}
            attempts={attempts.map((a) => ({
              id: a.id,
              kind: a.kind,
              score: a.score,
              passed: a.passed,
              created_at: a.created_at,
              grading_status: a.grading_status ?? null,
            }))}
            practiceSessions={practiceRows.map((r) => ({
              session_id: r.id,
              status: r.status,
              topic_ids: r.topic_ids,
              attempted: checkedCount(r),
              correct_count: r.correct_count,
              created_at: r.created_at ?? null,
              ended_at: r.ended_at ?? null,
              avg_process_score: r.summary?.avg_process_score ?? null,
            }))}
            notes={notes}
          />
        </Suspense>
      </main>
    </div>
  );
}
