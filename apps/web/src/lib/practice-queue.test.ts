import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  mastery: {} as Record<string, number>,
}));
vi.mock('@/lib/neon-db', () => ({
  getLearnerProfile: async () => db.profile,
  getConceptMastery: async () => db.mastery,
  getDueReviews: async () => [{ concept_id: 'integrals_techniques' }],
  getCurrentPlan: async () => null,
}));
import { pickPracticeFocusConcept } from './practice-queue';

const learner = (goal: string) => ({
  goal,
  points_group: '5pt',
  subjects: ['math'],
  personality_profile: { goal_key: goal },
});

describe('practice keeps to the learner’s exams', () => {
  beforeEach(() => {
    db.profile = learner('bagrut_math_5');
    db.mastery = { integrals_techniques: 0.1, derivatives_rules: 0.4 };
  });

  it('skips a weak topic that is outside the 5-unit exams', async () => {
    expect(await pickPracticeFocusConcept({ learnerId: 'a' })).toBe('derivatives_rules');
    expect(await pickPracticeFocusConcept({ learnerId: 'a', queueMode: 'due' })).toBe(
      'derivatives_rules',
    );
  });

  it('gives that topic to a university learner', async () => {
    db.profile = learner('university_prep');
    expect(await pickPracticeFocusConcept({ learnerId: 'a' })).toBe('integrals_techniques');
  });

  it('fills a chosen topic group only with what the learner is examined on', async () => {
    db.mastery = {};
    const picked = new Set<string | null>();
    for (let i = 0; i < 60; i++) {
      picked.add(await pickPracticeFocusConcept({ learnerId: 'a', topicIds: ['sequences'] }));
    }
    expect([...picked]).toEqual(['sequences_geometric']);
  });

  it('returns nothing when a 3-unit learner asks for integrals', async () => {
    db.profile = { ...learner('bagrut_math_3'), points_group: '3pt' };
    expect(await pickPracticeFocusConcept({ learnerId: 'a', topicIds: ['calculus_int'] })).toBeNull();
  });

  it('opens a topic the learner chose by name', async () => {
    expect(
      await pickPracticeFocusConcept({ learnerId: 'a', conceptFilter: 'integrals_techniques' }),
    ).toBe('integrals_techniques');
  });
});
