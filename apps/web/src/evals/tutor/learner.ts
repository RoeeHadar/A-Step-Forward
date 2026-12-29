/** The invented learner behind the live tutor eval; replaces the database reads. */
import type { ChatTurn, LearnerProfileRow } from '@/lib/neon-db';
import type { TutorCase } from './cases';

export const evalLearner: { current: Pick<TutorCase, 'mode' | 'history'> } = {
  current: { mode: 'direct' },
};

const STAMP = '2026-01-01T00:00:00.000Z';

export const learnerDb = {
  getLearnerProfile: async (learnerId: string): Promise<LearnerProfileRow> => ({
    learner_id: learnerId,
    goal: 'בגרות מתמטיקה 5 יחידות',
    grade_level: '12',
    points_group: '5pt',
    subjects: ['math', 'physics'],
    hours_per_week: 6,
    preferred_style: 'mixed',
    attention_span: 30,
    self_scores: null,
    background_notes: null,
    next_test_name: null,
    next_test_date: null,
    final_goal_date: null,
    mental_state: { anxiety: 4, motivation: 7 },
    personality_profile: { tutor_mode: evalLearner.current.mode },
    weak_concepts: null,
    strong_concepts: null,
    wellbeing_plan_bias: null,
    created_at: STAMP,
    updated_at: STAMP,
  }),
  fetchRecentChatTurns: async (_learnerId: string, agent: string): Promise<ChatTurn[]> =>
    (evalLearner.current.history ?? []).map((t) => ({ ...t, agent, created_at: STAMP })),
};
