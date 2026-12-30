/** Puts an invented student behind the chat route, in place of the database. */
import { evalLearner, learnerDb } from '@/evals/tutor/learner';
import type { ChatTurn, LearnerProfileRow } from '@/lib/neon-db';
import { buildStudentPicture, type StudentPicture } from '@/lib/student-picture';
import type { CompareCase, CompareStudent } from './cases';

const current: { student: CompareStudent | null } = { student: null };

export function setStudent(c: CompareCase): void {
  current.student = c.student;
  const mode = c.student.profile.personality_profile?.tutor_mode === 'socratic' ? 'socratic' : 'direct';
  evalLearner.current = { mode, history: c.history };
}

async function getLearnerProfile(learnerId: string): Promise<LearnerProfileRow> {
  const base = await learnerDb.getLearnerProfile(learnerId);
  const own = current.student?.profile ?? {};
  return {
    ...base,
    ...own,
    personality_profile: { ...base.personality_profile, ...own.personality_profile },
  };
}

/** For `vi.mock('@/lib/neon-db')`. */
export const studentDb: {
  getLearnerProfile: (learnerId: string) => Promise<LearnerProfileRow>;
  fetchRecentChatTurns: (learnerId: string, agent: string) => Promise<ChatTurn[]>;
} = { getLearnerProfile, fetchRecentChatTurns: learnerDb.fetchRecentChatTurns };

/** For `vi.mock('@/lib/student-picture-load')`: only the reading of rows is replaced. */
export async function loadStudentPicture(learnerId: string): Promise<StudentPicture> {
  const s = current.student;
  return buildStudentPicture({
    profile: await getLearnerProfile(learnerId),
    mastery: s?.mastery ?? [],
    answers: s?.answers ?? [],
    activeWeekConceptIds: s?.thisWeek ?? [],
  });
}
