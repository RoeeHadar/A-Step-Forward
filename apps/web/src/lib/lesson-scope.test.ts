import { describe, expect, it } from 'vitest';
import { isConceptInLessonIndex } from './lesson-index';
import { lessonIdForStudent, ownLessons } from './lesson-scope';
import { getFrontier } from './plan-pacing';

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

  it.each([
    'bagrut_math_3', 'bagrut_math_4', 'bagrut_math_5', 'bagrut_physics',
    'calculus1', 'linear_algebra', 'university_prep',
  ])('every lesson of the %s study plan is the student’s own', (goalKey) => {
    const own = ownLessons(goal(goalKey))!;
    const plan = getFrontier(goalKey)!.core.map((c) => c.id);
    expect(plan.length).toBeGreaterThan(10);
    const foreign = plan
      .map((id) => lessonIdForStudent(id, goal(goalKey)))
      .filter((id) => isConceptInLessonIndex(id) && !own.has(id));
    expect(foreign).toEqual([]);
  });

  it.each([
    ['bagrut_math_4', 'probability_basic'],
    ['bagrut_math_5', 'areas_between_curves'],
    ['calculus1', 'derivatives_trigonometric'],
    ['calculus1', 'volumes_of_revolution'],
  ])('%s includes %s', (goalKey, lesson) => {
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
