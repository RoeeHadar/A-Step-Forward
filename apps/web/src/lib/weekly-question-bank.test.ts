import { describe, expect, it, vi } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import kg from './kg-data.json';
import { listExamStyleItems } from './exam-style-corpus';
import { questionsByTopic, resolveLessonConceptId, resolveVariantLessonId } from './lesson-concept-resolve';
import { sanitizeConceptIds } from './plan-catalog';
import { getFrontier } from './plan-pacing';
import { buildFastPlanConceptOrder } from './plan-worklist';
import {
  learnerTrack,
  pickAuthoredQuestions,
  questionFitsLevel,
  testHabits,
  type LessonBankQuestion,
  type PickAuthoredInput,
} from './weekly-question-bank';

vi.mock('server-only', () => ({}));

const byId = (kg as unknown as {
  byId: Record<string, { points_levels: string[]; prerequisites: string[] }>;
}).byId;
const lessons = bundle as unknown as Record<
  string,
  { questions: Omit<LessonBankQuestion, 'concept_id'>[] }
>;
/** As the site reads them: the lesson of the learner's level first, then the general one. */
const questionsFor = (ids: string[], level: string | null): LessonBankQuestion[] => {
  const lessonsOf = new Map(ids.map((id) => [id, [resolveVariantLessonId(id, level), resolveLessonConceptId(id)]]));
  const rows = [...new Set([...lessonsOf.values()].flat())].flatMap((id) =>
    (lessons[id]?.questions ?? [])
      .filter((q) => q.kind === 'open' || q.kind === 'derivation')
      .map((q) => ({ ...q, concept_id: id })),
  );
  return questionsByTopic(rows, lessonsOf);
};

/** Every open question in these lessons is a university method, so AI is asked. */
const ONLY_ABOVE_SCHOOL = ['sequences_limits', 'volumes_of_revolution'];
const SCHOOL = ['3pt', '4pt', '5pt', 'hs_physics'];

function pick(conceptIds: string[], over: Partial<PickAuthoredInput> = {}) {
  return pickAuthoredQuestions({
    conceptIds,
    prerequisitesOf: (id) => byId[id]?.prerequisites ?? [],
    isUniversityTopic: (id) => !byId[id]!.points_levels.some((l) => SCHOOL.includes(l)),
    goalKeys: ['bagrut_math_5'],
    pointsGroup: '5pt',
    examItems: listExamStyleItems(),
    lessonQuestions: questionsFor(conceptIds, over.pointsGroup === undefined ? '5pt' : over.pointsGroup),
    count: 4,
    asked: new Map(),
    standingOf: () => 'unknown',
    ...over,
  });
}

/** The topics of a goal, by the names a study plan stores. */
const goalTopics = (goalKey: string) => [
  ...new Set(getFrontier(goalKey)!.core.flatMap((c) => sanitizeConceptIds([c.id]))),
];

/** Everything in the bank was asked before, except one question. */
const allBut = (id: string) =>
  new Map(
    [...listExamStyleItems(), ...Object.values(lessons).flatMap((l) => l.questions ?? [])]
      .filter((q) => q.id !== id)
      .map((q) => [q.id, 0]),
  );

describe('pickAuthoredQuestions on the real question bank', () => {
  it.each([
    ['3pt', 'bagrut_math_3'],
    ['4pt', 'bagrut_math_4'],
    ['5pt', 'bagrut_math_5'],
    ['hs_physics', 'bagrut_physics'],
  ])('has a question ready without AI for every %s topic', (level, goalKey) => {
    const topics = Object.keys(byId).filter((id) => byId[id]!.points_levels.includes(level));
    expect(topics.length).toBeGreaterThan(20);
    const empty = topics.filter((id) => pick([id], { goalKeys: [goalKey], pointsGroup: level }).length === 0);
    expect(empty.filter((id) => !ONLY_ABOVE_SCHOOL.includes(id))).toEqual([]);
  });

  it('takes the questions of the lesson for their level', () => {
    const own = new Set(lessons.integrals_intro__4pt!.questions.map((q) => q.id));
    const picks = pick(['integrals_intro'], { count: 50, examItems: [] });
    expect(picks.length).toBeGreaterThan(1);
    expect(picks.filter((p) => !own.has(p.item.id))).toEqual([]);
  });

  it('leaves out questions about a graph that is not shown', () => {
    const rows = questionsFor(['functions_quadratic'], '5pt');
    const from = (stem_he: string) =>
      pick(['functions_quadratic'], { count: 50, examItems: [], lessonQuestions: rows.map((q, i) => (i ? q : { ...q, stem_he })) });
    const asked = (picks: ReturnType<typeof pick>) => picks.some((p) => p.item.id === rows[0]!.id);
    expect(asked(from(rows[0]!.stem_he))).toBe(true);
    expect(asked(from('מגרף נתון של $f$, שרטטו איכותית את הנגזרת.'))).toBe(false);
    expect(asked(from('מהגרף של $y=f(x)$, הסבירו כמה פתרונות יש.'))).toBe(false);
  });

  it('never asks the same question twice when two topics share a lesson text', () => {
    const picks = pick(['statistics_descriptive', 'descriptive_stats'], {
      count: 50,
      examItems: [],
      pointsGroup: '3pt',
    });
    const stems = picks.map((p) => p.item.stem_he);
    expect(stems.length).toBeGreaterThan(1);
    expect(new Set(stems).size).toBe(stems.length);
  });

  it('asks only about topics of the week, and about each of them', () => {
    const week = ['logarithms', 'sequences_geometric', 'derivatives_rules'];
    const picks = pick(week);
    expect(new Set(picks.map((p) => p.concept_id))).toEqual(new Set(week));
  });

  it('leaves out exam items that also need a topic not learned yet', () => {
    // exam_5pt_mix_03 needs logarithms and also integrals.
    const picks = pick(['logarithms'], { count: 50 });
    const exam = picks.flatMap((p) => (p.source === 'exam_corpus' ? [p.item.id] : []));
    expect(exam).toEqual(['exam_5pt_log_01']);
  });

  it.each(['definite_integrals', 'areas_between_curves', 'derivatives_applications'])(
    'gives a 5-unit learner only full 5-unit questions on %s',
    (topic) => {
      const picks = pick([topic]);
      expect(picks).toHaveLength(3);
      for (const p of picks) {
        expect(p.source).toBe('exam_corpus');
        expect(p.source === 'exam_corpus' && p.item.level).toBe('5pt');
      }
    },
  );

  it.each([
    ['4pt', 'bagrut_math_4', ['areas_between_curves', 'derivatives_rules']],
    ['3pt', 'bagrut_math_3', ['sequences_arithmetic', 'word_problems']],
  ])('never gives a 5-unit exam question to a %s learner', (pointsGroup, goalKey, week) => {
    const picks = pick(week, {
      goalKeys: [goalKey],
      pointsGroup,
      count: 50,
    });
    expect(picks.length).toBeGreaterThan(0);
    for (const p of picks) if (p.source === 'exam_corpus') expect(p.item.level).not.toBe('5pt');
  });

  it('holds at most three full questions, or a mix that takes no longer', () => {
    for (const week of [['definite_integrals'], ['circles', 'logarithms'], ['algebra_basics', 'circles']]) {
      const picks = pick(week, { count: 50 });
      const full = picks.filter((p) => p.source === 'exam_corpus').length;
      expect(full + (picks.length - full) / 2).toBeLessThanOrEqual(3);
    }
  });

  it('files each exam question under real topics of its level, with points that add up', () => {
    const filed = listExamStyleItems().filter((it) => it.week_topics);
    expect(filed.length).toBeGreaterThan(20);
    for (const it of filed) {
      for (const topic of it.week_topics!) {
        const taught =
          byId[topic]?.points_levels.includes(it.level) ||
          it.goal_keys.some((key) => goalTopics(key).includes(topic));
        expect(taught, `${it.id} ${topic}`).toBe(true);
      }
      expect(it.parts.reduce((sum, p) => sum + p.points, 0), it.id).toBe(it.total_points);
      expect(it.sample_solution_he.split('\n').length, it.id).toBe(it.parts.length);
    }
  });

  it('can pick every filed exam question, by the topic names a study plan uses', () => {
    // A plan stores derivatives_trigonometric as derivatives_rules, for example.
    const missed = listExamStyleItems()
      .filter((it) => it.week_topics?.length)
      .filter((it) => {
        const weeks = it.week_topics!.flatMap((topic) => sanitizeConceptIds([topic]));
        return !weeks.some((id) => pick([id], { asked: allBut(it.id), goalKeys: it.goal_keys, pointsGroup: it.level })[0]?.item.id === it.id);
      });
    expect(missed.map((it) => it.id)).toEqual([]);
  });

  it.each([
    // Outside the 3-unit exams.
    ['3pt', 'bagrut_math_3', ['sequences_arithmetic', 'trigonometry_plane_sine_cosine_law']],
    // Outside the 4-unit exams or cut from 2027, but still in the plans' topic list.
    ['4pt', 'bagrut_math_4', ['trigonometry_identities', 'combinatorics', 'hypothesis_testing_intro']],
  ])('has a full question for every %s topic', (level, goalKey, except) => {
    const lacking = goalTopics(goalKey).filter(
      (id) => pick([id], { goalKeys: [goalKey], pointsGroup: level })[0]?.source !== 'exam_corpus',
    );
    expect(lacking.filter((id) => !except.includes(id))).toEqual([]);
  });

  it('asks a new 4-unit learner nothing about derivatives or integrals in the first weeks', () => {
    const topics = buildFastPlanConceptOrder({
      profile: {
        subjects: ['math'],
        self_scores: null,
        personality_profile: { goal_key: 'bagrut_math_4' },
      },
      mastery: {},
    });
    expect(topics.length).toBeGreaterThan(4);
    expect(topics.filter((id) => /integral|derivative/.test(id))).toEqual([]);
    const asked = pick(topics, { goalKeys: ['bagrut_math_4'], pointsGroup: '4pt' });
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.map((q) => q.item.id).filter((id) => /int|der|areas|vol/.test(id))).toEqual([]);
  });

  it('gives different questions on a retake and the same ones on a second click', () => {
    const ids = (asked: string[]) =>
      pick(['logarithms'], { asked: new Map(asked.map((id) => [id, 0])), count: 2 }).map((p) => p.item.id);
    const first = ids([]);
    expect(ids([])).toEqual(first);
    expect(ids(first).filter((id) => first.includes(id))).toEqual([]);
  });

  it('reaches every topic of a long week within two tests', () => {
    const week = ['circles', 'logarithms', 'sequences_geometric', 'functions_exponential', 'word_problems', 'limits'];
    const first = pick(week);
    const second = pick(week, { asked: new Map(first.map((p) => [p.item.id, 0])) });
    expect(new Set([...first, ...second].map((p) => p.concept_id))).toEqual(new Set(week));
  });

  it('gives no area question in a week that comes before areas', () => {
    const ids = pick(['integrals_polynomial_rational'], { count: 50 }).map((p) => p.item.id);
    expect(ids).toContain('exam_5pt_int_02');
    expect(ids).not.toContain('exam_5pt_int_01');
    expect(ids).not.toContain('exam_5pt_int_03');
  });

  it('never repeats a question that two topics share', () => {
    // Both names lead to the same lesson.
    const picks = pick(['derivatives_rules', 'derivatives_chain_rule'], { count: 50 });
    expect(new Set(picks.map((p) => p.item.id)).size).toBe(picks.length);
  });
});

describe('pickAuthoredQuestions leaves out unsuitable lesson questions', () => {
  const good: LessonBankQuestion = {
    id: 'good',
    concept_id: 'logarithms',
    kind: 'open',
    difficulty: 'medium',
    stem_en: 'Solve it.',
    stem_he: 'פתרו.',
    rubric_en: null,
    rubric_he: null,
    explanation_en: 'x=1',
    explanation_he: 'x=1',
    points_level_min: null,
  };
  it.each([
    ['multiple choice', { kind: 'mcq' as const }],
    ['easy', { difficulty: 'easy' as const }],
    ['no worked solution to grade against', { explanation_he: '' }],
    ['needs the lesson next to it', { stem_he: 'מתוך הפונקציה בשיעור זה, סקצו.' }],
    ['a template instead of a question', { stem_he: 'תרגיל מסלול לשיעור זה: יישמו את הרגל limits.' }],
    ['asks the learner to write the question', { stem_he: 'המציאו התנגשות 1D, פתרו.' }],
    ['talks about a drawing that is not there', { stem_he: 'בהינתן סקיצה של $y=f(x)$, תארו.' }],
    ['a university convergence proof', { stem_he: 'תארו טיעון MCT שמראה ש-$(a_n)$ מתכנסת.' }],
    ['above the learner’s level', { points_level_min: '5pt' }],
    ['university level', { points_level_min: 'uni' }],
  ])('%s', (_name, change) => {
    const picks = pick(['logarithms'], {
      examItems: [],
      pointsGroup: '4pt',
      goalKeys: ['bagrut_math_4'],
      lessonQuestions: [good, { ...good, ...change, id: 'bad' }],
    });
    expect(picks.map((p) => p.item.id)).toEqual(['good']);
  });

  it('keeps a question about a coordinate, which shares its Hebrew word with "lesson"', () => {
    const q = { ...good, stem_he: 'מצאו נקודה בשיעור ה-$x$ שלה הוא 3.' };
    expect(pick(['logarithms'], { examItems: [], lessonQuestions: [q] })).toHaveLength(1);
  });

  it('lets university learners have university questions', () => {
    expect(questionFitsLevel('uni', 'calc1', false)).toBe(true);
    expect(questionFitsLevel('uni', '5pt', false)).toBe(false);
    expect(questionFitsLevel('uni', null, false)).toBe(false);
    // Onboarding stores no level for most university learners.
    expect(questionFitsLevel('uni', null, true)).toBe(true);
  });
});

describe('retakes', () => {
  it('skip questions already asked in a topic while it has unused ones', () => {
    // The first topic gives 2 of its 4 questions, the others 1 of their 2.
    const week = ['circles', 'exponents', 'word_problems'];
    const ids = (asked: string[]) => pick(week, { asked: new Map(asked.map((id) => [id, 0])) }).map((p) => p.item.id);
    const first = ids([]);
    expect(first).toHaveLength(3);
    expect(ids(first).filter((id) => first.includes(id))).toEqual([]);
  });

  it.each([[['definite_integrals']], [['circles', 'logarithms']], [['limits', 'derivatives_rules', 'circles', 'logarithms', 'exponents']]])(
    'keep changing after the bank of %s runs out',
    (week) => {
      const asked = new Map<string, number>();
      let before: string[] = [];
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const ids = pick(week, { asked }).map((p) => p.item.id).sort();
        expect(ids.length).toBeGreaterThan(1);
        if (attempt > 0) expect(ids, `attempt ${attempt}`).not.toEqual(before);
        ids.forEach((id) => asked.set(id, attempt));
        before = ids;
      }
    },
  );
});

describe('weak and strong topics', () => {
  const week = ['circles', 'sequences_geometric'];
  const count = (weak: string, strong: string) => {
    const picks = pick(week, {
      standingOf: (id) => (id === weak ? 'weak' : id === strong ? 'strong' : 'unknown'),
    });
    return picks.filter((p) => p.concept_id === weak).length - picks.filter((p) => p.concept_id === strong).length;
  };

  it('give the weak topic at least as many questions, and the first one', () => {
    for (const [weak, strong] of [week, [...week].reverse()] as [string, string][]) {
      expect(count(weak, strong)).toBeGreaterThanOrEqual(0);
      const [first] = pick(week, { standingOf: (id) => (id === weak ? 'weak' : 'strong') });
      expect(first?.concept_id).toBe(weak);
    }
  });

  it('leave out the strong topic, not the weak one, when a week is too long', () => {
    const long = ['circles', 'logarithms', 'sequences_geometric', 'analytic_geometry'];
    for (const weak of long) {
      const strong = long.find((id) => id !== weak)!;
      const topics = pick(long, {
        standingOf: (id) => (id === weak ? 'weak' : id === strong ? 'strong' : 'unknown'),
      }).map((p) => p.concept_id);
      expect(topics).toContain(weak);
      expect(topics).not.toContain(strong);
    }
  });
});

describe('fitting the test to the learner', () => {
  const four = { goalKeys: ['bagrut_math_4'], pointsGroup: '4pt' };
  const week = ['derivatives_applications', 'circles', 'sequences_geometric'];
  const calm = { short: false, gentleStart: false };

  it('asks the easier question while a topic is weak, and the harder one once it is strong', () => {
    const first = (standing: 'weak' | 'strong') =>
      pick(['derivatives_applications'], { ...four, standingOf: () => standing })[0]!.item.difficulty;
    expect(first('weak')).toBe('medium');
    expect(first('strong')).toBe('hard');
  });

  it('prefers a question of the learner’s own level', () => {
    const [first] = pick(['word_problems'], { standingOf: () => 'weak' });
    expect(first?.item.id).toBe('exam_5pt_word_01');
  });

  it('gives two full questions, not three, to someone who needs a short test', () => {
    expect(pick(week, { ...four, habits: calm })).toHaveLength(3);
    expect(pick(week, { ...four, habits: { ...calm, short: true } })).toHaveLength(2);
  });

  it('opens with the best known of the picked topics for someone who is stressed', () => {
    const picks = pick(week, {
      ...four,
      habits: { short: true, gentleStart: true },
      standingOf: (id) => (id === 'circles' ? 'weak' : 'growing'),
    }).map((p) => p.concept_id);
    expect(picks).toHaveLength(2);
    expect(picks[0]).not.toBe('circles');
    expect(picks[1]).toBe('circles');
  });

  it('reads habits only from what the learner told us', () => {
    const how = { style: null, attentionMinutes: null, tutorMode: null, anxiety: null, afterHint: { answers: 0, correct: 0 }, gaveUp: 0 };
    expect(testHabits(undefined)).toEqual(calm);
    expect(testHabits(how)).toEqual(calm);
    expect(testHabits({ ...how, attentionMinutes: 45, anxiety: 5 })).toEqual(calm);
    expect(testHabits({ ...how, attentionMinutes: 20 })).toEqual({ short: true, gentleStart: false });
    expect(testHabits({ ...how, anxiety: 8 })).toEqual({ short: true, gentleStart: true });
  });
});

describe('learnerTrack', () => {
  const base = { goal: 'Pass Bagrut — Math 5pt', points_group: '5pt', subjects: ['math'] };
  it.each([
    ['the key onboarding stores', { ...base, personality_profile: { goal_key: 'bagrut_math_5' } }, ['bagrut_math_5'], '5pt'],
    ['no stored key: from the level', { ...base, personality_profile: null }, ['bagrut_math_5'], '5pt'],
    ['a goal changed after onboarding', { ...base, goal: 'University Calculus 1', points_group: null, personality_profile: { goal_key: 'bagrut_math_5' } }, ['calculus1'], 'calc1'],
    ['maths and physics', { ...base, points_group: '4pt', subjects: ['math', 'physics'], personality_profile: null }, ['bagrut_math_4', 'bagrut_physics'], '4pt'],
    ['a 5-unit goal but 4 units chosen', { ...base, points_group: '4pt', personality_profile: { goal_key: 'bagrut_math_5' } }, ['bagrut_math_4'], '4pt'],
    ['a physics goal and 5 units of maths', { ...base, goal: 'Pass Bagrut — Physics', personality_profile: { goal_key: 'bagrut_physics' } }, ['bagrut_physics', 'bagrut_math_5'], '5pt'],
    ['nothing known', { goal: 'x', points_group: null, subjects: [], personality_profile: null }, [], null],
  ])('%s', (_name, profile, goalKeys, pointsGroup) => {
    expect(learnerTrack(profile)).toEqual({ goalKeys, pointsGroup });
  });
});
