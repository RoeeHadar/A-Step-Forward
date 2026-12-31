import { describe, expect, it } from 'vitest';
import { CURRICULUM_CATEGORIES } from './curriculum-categories';
import frontiers from './goal-frontiers.generated.json';
import kg from './kg-data.json';
import { isConceptInLessonIndex } from './lesson-index';
import { resolveVariantLessonId } from './lesson-concept-resolve';
import {
  conceptAllowedForProfile,
  fitsSchoolExams,
  heldOutForLearner,
} from './quiz-concept-filter';
import scope from './school-scope.json';
import { canonicalConceptId } from './plan-catalog';
import {
  buildFastPlanConceptOrder,
  CONCEPTS_PER_ROLLING_WEEK,
  ROLLING_VISIBLE_WEEKS,
} from './plan-worklist';
import { droppedFrom2027, isHeldOut, type SchoolTrack } from './school-scope';

const TRACKS = ['3pt', '4pt', '5pt'] as const;
const category = (track: SchoolTrack) =>
  CURRICULUM_CATEGORIES.find((c) => c.id === `high_school_math_${track}`)!;
const listed = (c: (typeof CURRICULUM_CATEGORIES)[number]) =>
  new Set([...c.concept_ids, ...c.sections.flatMap((s) => s.concept_ids ?? [])]);
const goals = frontiers.goals as Record<string, { core: { id: string }[]; stretch: string[] }>;
const inKg = (id: string) => id in (kg as { byId: Record<string, unknown> }).byId;

type Profile = Parameters<typeof conceptAllowedForProfile>[1];
const learner = (points_group: string | null, goal: string) =>
  ({
    goal,
    points_group,
    subjects: ['math'],
    personality_profile: { goal_key: goal },
  }) as unknown as Profile;

describe.each(TRACKS)('school programme, %s', (track) => {
  const outside = scope.outside[track];

  it('names only topics the site knows', () => {
    const ids = [...outside, ...Object.keys(scope.dropped_2027[track])];
    expect(ids.filter((id) => !inKg(id) && !isConceptInLessonIndex(id))).toEqual([]);
  });

  it('does not list an outside topic on the level page', () => {
    const page = listed(category(track));
    expect(outside.filter((id) => page.has(id))).toEqual([]);
  });

  it('still shelves every outside lesson somewhere else', () => {
    const elsewhere = new Set(
      CURRICULUM_CATEGORIES.filter((c) => c.id !== category(track).id).flatMap((c) => [
        ...listed(c),
      ]),
    );
    const lost = outside.filter((id) => isConceptInLessonIndex(id) && !elsewhere.has(id));
    expect(lost).toEqual([]);
  });

  it('keeps held-out topics out of the study plan', () => {
    const goal = goals[`bagrut_math_${track[0]}`]!;
    const planned = [...goal.core.map((c) => c.id), ...goal.stretch];
    expect(planned.length).toBeGreaterThan(20);
    expect(planned.filter((id) => isHeldOut(id, track))).toEqual([]);
  });

  it('counts every examined topic on the level page as fitting the exams', () => {
    const profile = learner(track, `bagrut_math_${track[0]}`);
    const page = category(track).concept_ids.filter(inKg);
    const fitting = page.filter((id) => fitsSchoolExams(id, profile));
    expect(fitting).toEqual(page.filter((id) => !isHeldOut(id, track)));
    expect(fitting.length).toBeGreaterThan(15);
    expect(outside.filter((id) => fitsSchoolExams(id, profile))).toEqual([]);
  });

  it('keeps held-out topics out of quizzes', () => {
    const profile = learner(track, `bagrut_math_${track[0]}`);
    const held = [...outside, ...Object.keys(scope.dropped_2027[track])].filter((id) =>
      isHeldOut(id, track),
    );
    expect(held.filter((id) => conceptAllowedForProfile(id, profile))).toEqual([]);
  });
});

describe('who the school programme applies to', () => {
  it('never limits a prep or university learner, whatever their units', () => {
    for (const [points, goal] of [
      ['5pt', 'university_prep'],
      ['5pt', 'מכינה קדם אקדמית'],
      ['calc1', 'calculus1'],
    ] as const) {
      expect(heldOutForLearner('integrals_techniques', learner(points, goal))).toBe(false);
    }
    expect(heldOutForLearner('integrals_techniques', learner('5pt', 'bagrut_math_5'))).toBe(true);
    expect(heldOutForLearner('integrals_techniques', null)).toBe(false);
  });

  it('finds a topic outside the exams under its second id too', () => {
    const five = learner('5pt', 'bagrut_math_5');
    const three = learner('3pt', 'bagrut_math_3');
    expect(heldOutForLearner('uni_integration_techniques', five)).toBe(true);
    expect(heldOutForLearner('uni_derivatives', three)).toBe(true);
    expect(heldOutForLearner('uni_derivatives', five)).toBe(false);
    expect(heldOutForLearner('uni_integration_techniques', learner('calc1', 'calculus1'))).toBe(false);
  });

  it.each(TRACKS)('%s: the second id never hides a topic the student is taught', (track) => {
    const profile = learner(track, `bagrut_math_${track[0]}`);
    const taught = [...listed(category(track))].filter((id) => inKg(id) && !isHeldOut(id, track));
    expect(taught.length).toBeGreaterThan(10);
    expect(taught.filter((id) => heldOutForLearner(id, profile))).toEqual([]);
  });

  it('does not take topics away from calculus and university plans', () => {
    const calc = goals.calculus1!.core.map((c) => c.id);
    expect(calc).toContain('integrals_techniques');
  });
});

describe('examined topics whose lesson alias is a university lesson', () => {
  const topics = [
    'areas_between_curves',
    'integrals_polynomial_rational',
    'integrals_trigonometric',
    'integrals_substitution_basic',
  ];

  it('reach a 5-unit plan under their own name', () => {
    const core = goals.bagrut_math_5!.core.map((c) => c.id);
    const profile = learner('5pt', 'bagrut_math_5')!;
    const plan = buildFastPlanConceptOrder({
      profile,
      mastery: Object.fromEntries(core.map((id) => [id, topics.includes(id) ? 0.2 : 0.95])),
    });
    expect(topics.length).toBeLessThanOrEqual(ROLLING_VISIBLE_WEEKS * CONCEPTS_PER_ROLLING_WEEK);
    expect([...plan].sort()).toEqual([...topics].sort());
  });

  it.each(TRACKS)('no examined topic of the %s plan turns into a held-out one', (track) => {
    const core = goals[`bagrut_math_${track[0]}`]!.core.map((c) => c.id);
    const lost = core.filter((id) => isHeldOut(canonicalConceptId(id) ?? id, track));
    expect(lost).toEqual([]);
  });
});

describe('topics cut from the 2027 exams', () => {
  it('stay on the level page when the whole topic is cut, but out of plans', () => {
    for (const [id, track] of [
      ['hypothesis_testing', '4pt'],
      ['sequences_arithmetic', '5pt'],
      ['volumes_of_revolution_basic', '5pt'],
    ] as const) {
      expect(listed(category(track)).has(id), id).toBe(true);
      expect(droppedFrom2027(id, track)?.whole, id).toBe(true);
      expect(isHeldOut(id, track), id).toBe(true);
    }
  });

  it('stay in plans and practice when only a part is cut', () => {
    expect(droppedFrom2027('mathematical_induction', '5pt')?.whole).toBeUndefined();
    expect(isHeldOut('mathematical_induction', '5pt')).toBe(false);
  });

  it('are per level: arithmetic sequences are still examined at 4 units', () => {
    expect(droppedFrom2027('sequences_arithmetic', '4pt')).toBeNull();
    expect(goals.bagrut_math_4!.core.map((c) => c.id)).toContain('sequences_arithmetic');
  });
});

describe('sequence lessons at 5 units', () => {
  it('open the school lesson, not the one on limits and boundedness', () => {
    expect(resolveVariantLessonId('sequences_geometric', '5pt')).toBe('sequences_geometric__4pt');
    expect(resolveVariantLessonId('sequences_arithmetic', '5pt')).toBe('sequences_arithmetic__4pt');
  });

  it('leave the limits lesson reachable for university', () => {
    expect(resolveVariantLessonId('sequences_5pt', 'uni')).toBe('sequences_5pt');
  });
});
