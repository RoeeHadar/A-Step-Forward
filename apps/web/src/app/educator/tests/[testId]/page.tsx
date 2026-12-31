/** One test: the draft until it is sent, then the students' answers and their marks. */
import { notFound } from 'next/navigation';
import { TeacherShell } from '@/components/teacher-shell';
import { TeacherTestCheck } from '@/components/teacher-test-check';
import { TeacherTestDraft } from '@/components/teacher-test-draft';
import { requireTeacher } from '@/lib/require-teacher';
import { testOfTeacher } from '@/lib/teacher-tests';

export const dynamic = 'force-dynamic';

export default async function TeacherTestPage({
  params,
  searchParams,
}: {
  params: Promise<{ testId: string }>;
  searchParams: Promise<{ student?: string; new?: string }>;
}) {
  const { testId } = await params;
  const teacherId = await requireTeacher(`/educator/tests/${testId}`);
  const sp = await searchParams;
  const test = await testOfTeacher(teacherId, testId);
  if (!test) notFound();
  return (
    <TeacherShell>
      {test.sentAt ? (
        <TeacherTestCheck test={test} start={sp.student ?? null} />
      ) : (
        <TeacherTestDraft test={test} fill={sp.new === '1'} />
      )}
    </TeacherShell>
  );
}
