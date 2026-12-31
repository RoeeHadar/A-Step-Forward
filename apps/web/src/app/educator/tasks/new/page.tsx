/** Give a task. `?class=`, `?students=` and `?concept=` fill in the form. */
import { TeacherShell } from '@/components/teacher-shell';
import { TeacherTaskForm } from '@/components/teacher-task-form';
import { tellApart } from '@/lib/class-overview';
import { catalogDedupeKey } from '@/lib/lesson-concept-resolve';
import { requireTeacher } from '@/lib/require-teacher';
import { listTeacherStudents } from '@/lib/social-db';
import { loadClassPictures } from '@/lib/student-picture-load';
import { topicChoices } from '@/lib/teacher-test-students';
import { listClasses } from '@/lib/teacher-tools';

export const dynamic = 'force-dynamic';

export default async function NewTaskPage({
  searchParams,
}: {
  searchParams: Promise<{
    class?: string;
    students?: string;
    concept?: string;
  }>;
}) {
  const teacherId = await requireTeacher('/educator/tasks/new');
  const sp = await searchParams;
  const [students, classes] = await Promise.all([
    listTeacherStudents(teacherId),
    listClasses(teacherId),
  ]);
  const pictures = await loadClassPictures(students.map((s) => s.clerk_user_id));
  const topics = topicChoices(pictures);
  const names = tellApart(
    students.map((s) => ({ id: s.clerk_user_id, name: s.real_name, username: s.username })),
  );
  const ids = new Set(students.map((s) => s.clerk_user_id));
  const group = classes.find((c) => c.id === sp.class);
  const asked = String(sp.students ?? '')
    .split(',')
    .filter((id) => ids.has(id));
  const wanted = catalogDedupeKey(String(sp.concept ?? ''));
  return (
    <TeacherShell>
      <TeacherTaskForm
        students={students.map((s) => ({
          id: s.clerk_user_id,
          name: names.get(s.clerk_user_id)!,
        }))}
        classes={classes}
        topics={topics}
        start={{
          students: asked.length > 0 ? asked : (group?.studentIds ?? []),
          concept: topics.find((t) => catalogDedupeKey(t.id) === wanted)?.id ?? '',
        }}
      />
    </TeacherShell>
  );
}
