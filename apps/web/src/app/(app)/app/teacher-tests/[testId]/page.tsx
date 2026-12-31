/** A test from the student's teacher. */
import { notFound, redirect } from 'next/navigation';
import { StudentTestView } from '@/components/student-test';
import { getAuthContext } from '@/lib/auth';
import { testOfStudent } from '@/lib/teacher-tests';

export const dynamic = 'force-dynamic';

export default async function StudentTestPage({ params }: { params: Promise<{ testId: string }> }) {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/sign-in');
  const found = await testOfStudent(ctx.userId, (await params).testId);
  if (!found) notFound();
  return <StudentTestView test={found.test} open={found.open} now={Date.now()} />;
}
