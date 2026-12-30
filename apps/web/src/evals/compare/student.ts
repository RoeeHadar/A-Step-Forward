/** Puts an invented student behind the chat route, in place of the database. */
import { evalLearner, learnerDb } from '@/evals/tutor/learner';
import { resolveConceptTitles } from '@/lib/concept-display-names';
import type { ChatTurn, LearnerProfileRow, LearningPlan } from '@/lib/neon-db';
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

const masteryScores = () =>
  Object.fromEntries((current.student?.mastery ?? []).map((m) => [m.conceptId, m.score]));

/** The plan as the site would load it: this week's topics, and the pace towards the goal. */
async function getCurrentPlan(learnerId: string): Promise<LearningPlan | null> {
  const topics = current.student?.thisWeek ?? [];
  if (topics.length === 0) return null;
  // Not at the top: the mock of neon-db imports this file.
  const { computePlanPacing } = await import('@/lib/neon-db');
  const profile = await getLearnerProfile(learnerId);
  const mastery = masteryScores();
  return {
    id: 'invented-plan',
    learner_id: learnerId,
    goal: profile.goal ?? '',
    start_date: new Date().toISOString().slice(0, 10),
    end_date: null,
    status: 'active',
    weeks: [
      {
        id: 'invented-week',
        plan_id: 'invented-plan',
        week_number: 1,
        concepts: topics.map((id) => {
          const titles = resolveConceptTitles(id);
          return {
            concept_id: id,
            name: titles.title_en,
            name_he: titles.title_he,
            subject: 'math',
            mastery: mastery[id] ?? null,
            suggested_sections: [],
            recommended_bagrut: [],
          };
        }),
        quiz_due_at: null,
        status: 'active',
      },
    ],
    pacing: computePlanPacing(profile, mastery),
  };
}

/** For `vi.mock('@/lib/neon-db')`. */
export const studentDb: {
  getLearnerProfile: (learnerId: string) => Promise<LearnerProfileRow>;
  fetchRecentChatTurns: (learnerId: string, agent: string) => Promise<ChatTurn[]>;
  getConceptMastery: (learnerId: string) => Promise<Record<string, number>>;
  getCurrentPlan: (learnerId: string) => Promise<LearningPlan | null>;
} = {
  getLearnerProfile,
  fetchRecentChatTurns: learnerDb.fetchRecentChatTurns,
  getConceptMastery: async () => masteryScores(),
  getCurrentPlan,
};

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

/**
 * For `vi.mock('@/lib/learning-plan')`: the skill path reads practised skills
 * with its own database client. Without one it would call every topic 0% known,
 * strong ones too, so leave it out: our chat is told less, never wrong.
 */
export const noSkillPath = { buildLearningPlan: async () => null };
