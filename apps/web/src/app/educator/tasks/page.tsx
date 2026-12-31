/** Every task the teacher gave, newest first. */
import { TeacherShell } from '@/components/teacher-shell';
import { TeacherTaskList, type GivenTask } from '@/components/teacher-task-list';
import { requireTeacher } from '@/lib/require-teacher';
import { isOpen } from '@/lib/teacher-task-state';
import { taskName } from '@/lib/teacher-task-row';
import { tasksOfTeacher } from '@/lib/teacher-tools';

export const dynamic = 'force-dynamic';

export default async function TeacherTasksPage() {
  const teacherId = await requireTeacher('/educator/tasks');
  const tasks = new Map<string, GivenTask>();
  for (const t of await tasksOfTeacher(teacherId)) {
    const given = tasks.get(t.id) ?? {
      id: t.id,
      kind: t.kind,
      items: t.items,
      name: taskName(t),
      dueAt: t.dueAt,
      students: 0,
      finished: 0,
      toRead: 0,
    };
    given.students += 1;
    given.finished += isOpen(t.progress) ? 0 : 1;
    given.toRead += t.progress.state === 'sent' ? 1 : 0;
    tasks.set(t.id, given);
  }
  return (
    <TeacherShell>
      <TeacherTaskList tasks={[...tasks.values()]} />
    </TeacherShell>
  );
}
