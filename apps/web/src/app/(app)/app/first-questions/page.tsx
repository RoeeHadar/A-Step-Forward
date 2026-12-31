/** /app/first-questions — a few questions before the site knows the student. */
import { redirect } from 'next/navigation';
import { FirstQuestions } from '@/components/first-questions';
import { getAuthContext } from '@/lib/auth';
import { firstQuestionsDone } from '@/lib/student-ways-load';

export const dynamic = 'force-dynamic';

export default async function FirstQuestionsPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/sign-in');
  if (await firstQuestionsDone(ctx.userId).catch(() => false)) redirect('/app');
  return <FirstQuestions />;
}
