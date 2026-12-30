import { describe, expect, it } from 'vitest';
import { lessonIdForStudent, ownLessons } from './lesson-scope';

const goal = (...goalKeys: string[]) => ({ goalKeys, pointsGroup: null });

describe('the lessons that are a student’s own', () => {
  it.each([
    ['equations_quadratic', 'bagrut_math_3', 'equations_quadratic'],
    ['equations_quadratic', 'bagrut_math_4', 'equations_quadratic__4pt'],
    ['equations_quadratic', 'bagrut_math_5', 'equations_quadratic__5pt'],
    ['limits', 'bagrut_math_4', 'limits_4pt'],
    ['limits', 'bagrut_math_5', 'limits_5pt'],
    ['friction', 'bagrut_physics', 'friction'],
  ])('%s for %s is %s', (topic, goalKey, lesson) => {
    expect(lessonIdForStudent(topic, goal(goalKey))).toBe(lesson);
    expect(ownLessons(goal(goalKey))!.has(lesson)).toBe(true);
  });

  it('leaves out what the student’s exams do not ask', () => {
    for (const outside of ['limits', 'lhopital_rule', 'integration_by_parts', 'equations_quadratic']) {
      expect(ownLessons(goal('bagrut_math_5'))!.has(outside)).toBe(false);
    }
  });

  it('opens the general lesson when the student has no version of their own', () => {
    expect(lessonIdForStudent('lhopital_rule', goal('bagrut_math_5'))).toBe('lhopital_rule');
    expect(lessonIdForStudent('limits', null)).toBe('limits');
  });

  it('someone taking maths and physics has the lessons of both', () => {
    const own = ownLessons(goal('bagrut_math_5', 'bagrut_physics'))!;
    expect(own.has('limits_5pt') && own.has('friction')).toBe(true);
  });

  it('uses the points group when no goal is known, and guesses nothing without either', () => {
    expect(ownLessons({ goalKeys: [], pointsGroup: 'physics1' })!.has('newton_laws')).toBe(true);
    expect(ownLessons({ goalKeys: [], pointsGroup: null })).toBeNull();
    expect(ownLessons({ goalKeys: ['constructor'], pointsGroup: 'toString' })).toBeNull();
  });
});
