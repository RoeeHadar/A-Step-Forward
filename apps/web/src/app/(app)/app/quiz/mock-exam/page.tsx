import { MockExamClient } from '@/components/mock-exam-client';
import { getAuthContext } from '@/lib/auth';
import { getLearnerProfile } from '@/lib/neon-db';
import { getFrontier } from '@/lib/plan-pacing';
import { examsForLevel, isExamForGroup } from '@/lib/test-plan';
import { learnerTrack } from '@/lib/weekly-question-bank';
import { getMockExamById, listMockExams } from '@/lib/mock-exam-catalog';
import type { SeedMockExam } from '@/lib/mock-exam-seed-types';

export default async function MockExamPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const params = await searchParams;
  const ctx = await getAuthContext().catch(() => null);
  const profile = ctx ? await getLearnerProfile(ctx.learnerId).catch(() => null) : null;
  // Only exams at the student's level or their goal's, and the one a link names.
  const all = listMockExams();
  const own = examsForLevel(all, learnerTrack(profile).pointsGroup);
  const goalKey = (profile?.personality_profile as { goal_key?: string } | null)?.goal_key;
  const goalGroup = getFrontier(goalKey)?.points_group ?? null;
  const exams = all.filter((e) => own.includes(e) || isExamForGroup(e, goalGroup) || e.id === params.id);
  // Serializable map only — never pass getMockExamById (functions cannot cross RSC → client).
  const examsById: Record<string, SeedMockExam> = {};
  for (const entry of exams) {
    const full = getMockExamById(entry.id);
    if (full) examsById[entry.id] = full;
  }

  return (
    <MockExamClient
      exams={exams}
      examsById={examsById}
      initialExamId={params.id ?? null}
    />
  );
}
