/** One task from the student's teacher. */
import { notFound, redirect } from 'next/navigation';
import { StudentTaskView } from '@/components/student-task-view';
import { getAuthContext } from '@/lib/auth';
import { learnConceptHrefFromProfile } from '@/lib/learn-routes';
import { getLessonIndexEntry } from '@/lib/lesson-index';
import { getLearnerProfile } from '@/lib/neon-db';
import { taskRow } from '@/lib/teacher-task-row';
import { tasksOfStudent } from '@/lib/teacher-tools';

export const dynamic = 'force-dynamic';

export default async function StudentTaskPage({ params }: { params: Promise<{ taskId: string }> }) {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/sign-in');
  const { taskId } = await params;
  const [task] = await tasksOfStudent(ctx.userId, taskId);
  if (!task) notFound();

  let href: string | null = null;
  if (task.kind === 'practice') href = `/app/practice?task=${task.id}`;
  if (task.kind === 'lesson') {
    const profile = await getLearnerProfile(ctx.userId).catch(() => null);
    href = learnConceptHrefFromProfile(
      task.conceptId!,
      getLessonIndexEntry(task.conceptId!)?.subject ?? 'math',
      profile?.points_group,
      profile?.subjects,
    );
  }
  return (
    <StudentTaskView task={taskRow(task)} href={href} answer={task.answer} reply={task.reply} />
  );
}
