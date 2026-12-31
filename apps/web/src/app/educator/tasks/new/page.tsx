/** Give a task. `?class=`, `?students=` and `?concept=` fill in the form. */
import { TeacherShell } from '@/components/teacher-shell';
import { TeacherTaskForm, type TopicChoice } from '@/components/teacher-task-form';
import { tellApart } from '@/lib/class-overview';
import { catalogDedupeKey } from '@/lib/lesson-concept-resolve';
import { requireTeacher } from '@/lib/require-teacher';
import { listTeacherStudents } from '@/lib/social-db';
import { topicNames } from '@/lib/student-picture';
import { loadClassPictures } from '@/lib/student-picture-load';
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
  // Only topics from the students' own exams or courses.
  const topics = new Map<string, TopicChoice>();
  for (const [student, { picture }] of pictures) {
    const own = [
      ...picture.scope,
      ...picture.concepts.filter((c) => c.answers > 0).map((c) => c.conceptId),
    ];
    // School and university can name one topic differently.
    for (const [key, id] of new Map(own.map((c) => [catalogDedupeKey(c), c]))) {
      const topic = topics.get(key) ?? {
        id,
        name: topicNames(id),
        students: [],
      };
      topic.students.push(student);
      topics.set(key, topic);
    }
  }
  const names = tellApart(
    students.map((s) => ({ id: s.clerk_user_id, name: s.real_name, username: s.username })),
  );
  const ids = new Set(students.map((s) => s.clerk_user_id));
  const group = classes.find((c) => c.id === sp.class);
  const asked = String(sp.students ?? '')
    .split(',')
    .filter((id) => ids.has(id));
  return (
    <TeacherShell>
      <TeacherTaskForm
        students={students.map((s) => ({
          id: s.clerk_user_id,
          name: names.get(s.clerk_user_id)!,
        }))}
        classes={classes}
        topics={[...topics.values()]}
        start={{
          students: asked.length > 0 ? asked : (group?.studentIds ?? []),
          concept: topics.get(catalogDedupeKey(String(sp.concept ?? '')))?.id ?? '',
        }}
      />
    </TeacherShell>
  );
}
