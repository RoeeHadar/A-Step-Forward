import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { LearnerProfileRow } from './neon-db';
import { getQuizMode, minutesPerExamQuestion, quizLevelKeys } from './quiz-builder';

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
