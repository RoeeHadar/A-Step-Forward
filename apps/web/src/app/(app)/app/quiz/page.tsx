/**
 * /app/quiz — the test that fits the student now, the bigger ones on the way to
 * their exam, and past tests. There is no list of topics to choose from.
 * `?topics=` makes the first test about the topics of the page they came from.
 */
import { redirect } from 'next/navigation';
import { QuizPageClient } from '@/components/quiz-page-client';
import { getAuthContext } from '@/lib/auth';
import { currentActiveWeek } from '@/lib/exam-prep';
import kg from '@/lib/kg-data.json';
import { listMockExams } from '@/lib/mock-exam-catalog';
import { getCurrentPlan, getLearnerProfile } from '@/lib/neon-db';
import { minutesPerExamQuestion } from '@/lib/quiz-builder';
import { loadStudentPicture } from '@/lib/student-picture-load';
import { listTestAttempts } from '@/lib/test-attempts';
import { planTests } from '@/lib/test-plan';

export const dynamic = 'force-dynamic';

const known = new Set((kg.concepts as Array<{ id: string }>).map((c) => c.id));

export default async function TestsHomePage({
  searchParams,
}: {
  searchParams: Promise<{ topics?: string | string[] }>;
}) {
  const ctx = await getAuthContext().catch(() => null);
  if (!ctx) redirect('/sign-in');
  const { topics } = await searchParams;

  const [profile, plan, attempts] = await Promise.all([
    getLearnerProfile(ctx.learnerId).catch(() => null),
    getCurrentPlan(ctx.learnerId).catch(() => null),
    listTestAttempts(ctx.learnerId, 30),
  ]);
  const picture = await loadStudentPicture(ctx.learnerId, {
    plan,
    ...(profile ? { profile } : {}),
  });
  const week = plan ? currentActiveWeek(plan) : undefined;

  return (
    <QuizPageClient
      plan={planTests({
        picture,
        week: plan && week ? { ...week, planId: plan.id } : null,
        attempts,
        exams: listMockExams(),
        minutesPerQuestion: minutesPerExamQuestion(profile),
        arrivedWith: String(topics ?? '')
          .split(',')
          .filter((id) => known.has(id)),
      })}
    />
  );
}
