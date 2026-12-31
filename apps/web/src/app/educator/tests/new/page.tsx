/** Set up a test. `?class=`, `?students=` and `?concept=` fill in the form. */
import { TeacherShell } from '@/components/teacher-shell';
import { TeacherTestForm } from '@/components/teacher-test-form';
import { tellApart } from '@/lib/class-overview';
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { requireTeacher } from '@/lib/require-teacher';
import { listTeacherStudents } from '@/lib/social-db';
import { loadClassPictures } from '@/lib/student-picture-load';
import { courseChoices } from '@/lib/teacher-test-students';
import { listClasses } from '@/lib/teacher-tools';

export const dynamic = 'force-dynamic';

export default async function NewTestPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string; students?: string; concept?: string }>;
}) {
  const teacherId = await requireTeacher('/educator/tests/new');
  const sp = await searchParams;
  const [students, classes] = await Promise.all([
    listTeacherStudents(teacherId),
    listClasses(teacherId),
  ]);
  const pictures = await loadClassPictures(students.map((s) => s.clerk_user_id));
  const courses = courseChoices(pictures);
  const names = tellApart(
    students.map((s) => ({ id: s.clerk_user_id, name: s.real_name, username: s.username })),
  );
  const asked = String(sp.students ?? '')
    .split(',')
    .filter((id) => names.has(id));
  const wanted = catalogDedupeKey(String(sp.concept ?? ''));
  return (
    <TeacherShell>
      <TeacherTestForm
        students={students.map((s) => ({
          id: s.clerk_user_id,
          name: names.get(s.clerk_user_id)!,
          group: pictures.get(s.clerk_user_id)?.picture.pointsGroup ?? null,
        }))}
        classes={classes}
        courses={courses}
        start={{
          students:
            asked.length > 0 ? asked : (classes.find((c) => c.id === sp.class)?.studentIds ?? []),
          concept:
            courses.flatMap((c) => c.topics).find((t) => catalogDedupeKey(t.id) === wanted)?.id ??
            '',
        }}
      />
    </TeacherShell>
  );
}
