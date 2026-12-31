/** One task: how each student is doing, and their answers. */
import { notFound } from 'next/navigation';
import { TeacherShell } from '@/components/teacher-shell';
import { TeacherTaskView } from '@/components/teacher-task-view';
import { requireTeacher } from '@/lib/require-teacher';
import { taskRow } from '@/lib/teacher-task-row';
import { tasksOfTeacher } from '@/lib/teacher-tools';

export const dynamic = 'force-dynamic';

export default async function TeacherTaskPage({ params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  const teacherId = await requireTeacher(`/educator/tasks/${taskId}`);
  const rows = await tasksOfTeacher(teacherId, taskId);
  if (rows.length === 0) notFound();
  return (
    <TeacherShell>
      <TeacherTaskView
        task={taskRow(rows[0]!)}
        students={rows.map((r) => ({
          id: r.studentId,
          name: r.studentName,
          progress: r.progress,
          answer: r.answer,
          reply: r.reply,
        }))}
      />
    </TeacherShell>
  );
}
