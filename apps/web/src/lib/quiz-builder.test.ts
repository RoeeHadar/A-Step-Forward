import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { LearnerProfileRow } from './neon-db';
import frontiers from './goal-frontiers.generated.json';
import { getQuizMode, minutesPerExamQuestion, quizLevelKeys, topicsForTest } from './quiz-builder';

/** As onboarding saves it: `goal` is display text, the key is in the personality profile. */
const saved = (goal: string, goal_key: string, points_group: string | null, subjects = ['math']) =>
  ({ goal, points_group, subjects, personality_profile: { goal_key } }) as unknown as LearnerProfileRow;

describe("the student's level, as the AI test writer gets it", () => {
  it.each([
    [saved('Pass Bagrut — Math 5pt', 'bagrut_math_5', '5pt'), ['5pt'], 'bagrut_open', 22],
    [saved('Pass Bagrut — Math 4pt', 'bagrut_math_4', '4pt'), ['4pt'], 'bagrut_open', 22],
    [saved('Pass Calculus 1', 'calculus1', null, ['calculus']), ['calc1'], 'university_open', 35],
    [null, [], 'bagrut_open', 22],
  ] as const)('%#: %j', (profile, levels, mode, minutes) => {
    expect(quizLevelKeys(profile)).toEqual(levels);
    expect(getQuizMode(profile)).toBe(mode);
    expect(minutesPerExamQuestion(profile)).toBe(minutes);
  });
});

describe('the topics a test is about', () => {
  it.each(['bagrut_math_3', 'bagrut_math_4', 'bagrut_math_5'] as const)(
    'can be any topic of the goal, so an offered test is never swapped: %s',
    (key) => {
      const { points_group, core } = frontiers.goals[key];
      const ids = core.map((c) => c.id);
      expect(topicsForTest(ids, saved('x', key, points_group))).toEqual(ids);
    },
  );

  it('can be a topic of the level page that the catalog levels miss', () => {
    const three = saved('x', 'bagrut_math_3', '3pt');
    const four = saved('x', 'bagrut_math_4', '4pt');
    expect(topicsForTest(['circles', 'functions_exponential'], three)).toHaveLength(2);
    expect(topicsForTest(['logarithms', 'derivatives_rules'], four)).toHaveLength(2);
    // Outside the 4-unit exams, and maths for someone who only takes physics.
    expect(topicsForTest(['combinatorics'], four)).toEqual([]);
    const physics = saved('x', 'bagrut_physics', 'hs_physics', ['physics']);
    expect(topicsForTest(['logarithms'], physics)).toEqual([]);
  });

  it('still refuses what is above the level, and what is not a topic', () => {
    const four = saved('x', 'bagrut_math_4', '4pt');
    expect(topicsForTest(['complex_numbers', 'made_up'], four)).toEqual([]);
  });
});
