/** A test on paper: the questions, or with `?solutions=1` the teacher's solutions. */
import { notFound, redirect } from 'next/navigation';
import { TeacherShell } from '@/components/teacher-shell';
import { TeacherTestPrint } from '@/components/teacher-test-print';
import { requireTeacher } from '@/lib/require-teacher';
import { questionProblem } from '@/lib/teacher-test';
import { testOfTeacher } from '@/lib/teacher-tests';

export const dynamic = 'force-dynamic';

export default async function PrintTestPage({
  params,
  searchParams,
}: {
  params: Promise<{ testId: string }>;
  searchParams: Promise<{ solutions?: string }>;
}) {
  const { testId } = await params;
  const teacherId = await requireTeacher(`/educator/tests/${testId}/print`);
  const test = await testOfTeacher(teacherId, testId);
  if (!test) notFound();
  // Students' own versions stay on the site, and nothing unchecked reaches paper.
  const { shared, setup } = test;
  if (setup.perStudent || shared.length === 0 || shared.some(questionProblem)) {
    redirect(`/educator/tests/${testId}`);
  }
  return (
    <TeacherShell>
      <TeacherTestPrint test={test} solutions={(await searchParams).solutions === '1'} />
    </TeacherShell>
  );
}
