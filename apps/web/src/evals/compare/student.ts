/** Puts an invented student behind the chat route, in place of the database. */
import { evalLearner, learnerDb } from '@/evals/tutor/learner';
import kg from '@/lib/kg-data.json';
import { resolveConceptTitles } from '@/lib/concept-display-names';
import type { ChatTurn, DueReviewItem, LearnerProfileRow, LearningPlan } from '@/lib/neon-db';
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

const DAY_MS = 86_400_000;

const masteryScores = () =>
  Object.fromEntries((current.student?.mastery ?? []).map((m) => [m.conceptId, m.score]));

/** The plan as the site would load it: practised topics in a past week, this week's topics, and the pace towards the goal. */
async function getCurrentPlan(learnerId: string): Promise<LearningPlan | null> {
  const topics = current.student?.thisWeek ?? [];
  if (topics.length === 0) return null;
  // Not at the top: the mock of neon-db imports this file.
  const { computePlanPacing } = await import('@/lib/neon-db');
  const profile = await getLearnerProfile(learnerId);
  const mastery = masteryScores();
  const week = (week_number: number, ids: string[], status: string) => ({
    id: `invented-week-${week_number}`,
    plan_id: 'invented-plan',
    week_number,
    concepts: ids.map((id) => {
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
    status,
  });
  const practised = Object.keys(mastery).filter((id) => !topics.includes(id));
  return {
    id: 'invented-plan',
    learner_id: learnerId,
    goal: profile.goal ?? '',
    start_date: new Date(Date.now() - 14 * DAY_MS).toISOString().slice(0, 10),
    end_date: null,
    status: 'active',
    weeks: [week(1, practised, 'completed'), week(2, topics, 'active')],
    pacing: computePlanPacing(profile, mastery),
  };
}

const skillsOf = new Map(
  (kg as { concepts: Array<{ id: string; skill_atoms?: string[] }> }).concepts.map((c) => [
    c.id,
    c.skill_atoms ?? [],
  ]),
);

/** Like the site for skills without a review date: due a day after the last practice, weakest first. */
async function getDueReviews(): Promise<DueReviewItem[]> {
  const answers = current.student?.answers ?? [];
  return [...new Set(answers.map((a) => a.conceptId))]
    .flatMap((id) => {
      const own = answers.filter((a) => a.conceptId === id);
      const last = Math.max(...own.map((a) => Date.parse(a.at)));
      if (Date.now() - last <= DAY_MS) return [];
      const titles = resolveConceptTitles(id);
      return [
        {
          // The invented answers don't say which skill they used, so take the topic's first.
          atom_id: skillsOf.get(id)?.[0] ?? id,
          concept_id: id,
          concept_name: titles.title_en,
          concept_name_he: titles.title_he,
          last_score: own.filter((a) => a.correct).length / own.length,
          times_practiced: own.length,
        },
      ];
    })
    .sort((a, b) => a.last_score - b.last_score);
}

/** For `vi.mock('@/lib/neon-db')`. */
export const studentDb: {
  getLearnerProfile: (learnerId: string) => Promise<LearnerProfileRow>;
  fetchRecentChatTurns: (learnerId: string, agent: string) => Promise<ChatTurn[]>;
  getConceptMastery: (learnerId: string) => Promise<Record<string, number>>;
  getCurrentPlan: (learnerId: string) => Promise<LearningPlan | null>;
  getDueReviews: () => Promise<DueReviewItem[]>;
  getWeekAtomMastery: () => Promise<never>;
} = {
  getLearnerProfile,
  fetchRecentChatTurns: learnerDb.fetchRecentChatTurns,
  getConceptMastery: async () => masteryScores(),
  getCurrentPlan,
  getDueReviews,
  // An empty list would say "no reviews due, no weak drills"; failing leaves the weekly block out.
  getWeekAtomMastery: async () => {
    throw new Error('Skills are not part of the invented student');
  },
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

/** For `vi.mock('@/lib/learner-xp')`: zero points would say the student did nothing. */
export const noXp = {
  ensureXpSnapshot: async () => {
    throw new Error('XP is not part of the invented student');
  },
};

/**
 * For `vi.mock('@/lib/learning-plan')`: the skill path reads practised skills
 * with its own database client. Without one it would call every topic 0% known,
 * strong ones too, so leave it out: our chat is told less, never wrong.
 */
export const noSkillPath = { buildLearningPlan: async () => null };
