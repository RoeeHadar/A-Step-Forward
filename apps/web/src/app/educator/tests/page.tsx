/** Every test the teacher wrote, newest first. */
import { TeacherShell } from '@/components/teacher-shell';
import { TeacherTestList } from '@/components/teacher-test-list';
import { requireTeacher } from '@/lib/require-teacher';
import { testsOfTeacher } from '@/lib/teacher-tests';

export const dynamic = 'force-dynamic';

export default async function TeacherTestsPage() {
  const teacherId = await requireTeacher('/educator/tests');
  return (
    <TeacherShell>
      <TeacherTestList tests={await testsOfTeacher(teacherId)} />
    </TeacherShell>
  );
}
