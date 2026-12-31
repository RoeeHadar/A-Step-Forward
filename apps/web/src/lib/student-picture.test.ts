import { describe, expect, it } from 'vitest';
import kg from './kg-data.json';
import type { LearnerProfileRow } from './neon-db';
import { getCategoryById } from './curriculum-categories';
import { isHeldOut } from './school-scope';
import {
  buildStudentPicture,
  type AnswerRecord,
  type MasteryRecord,
  type StudentPictureInput,
} from './student-picture';
import { answersFromPractice, answersFromTests } from './student-picture-load';

const NOW = new Date('2026-12-30T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

function profile(over: Partial<LearnerProfileRow> = {}): LearnerProfileRow {
  return {
    learner_id: 'made-up',
    goal: 'Bagrut Math 5 units',
    grade_level: '11',
    points_group: '5pt',
    subjects: ['math'],
    hours_per_week: 6,
    preferred_style: 'practice_first',
    attention_span: 20,
    self_scores: null,
    background_notes: null,
    next_test_name: null,
    next_test_date: '2027-01-20',
    final_goal_date: '2027-05-20',
    mental_state: { anxiety: 8 },
    personality_profile: { goal_key: 'bagrut_math_5', tutor_mode: 'direct' },
    weak_concepts: null,
    strong_concepts: null,
    wellbeing_plan_bias: null,
    created_at: daysAgo(30),
    updated_at: daysAgo(1),
    ...over,
  };
}

function answers(conceptId: string, pattern: string, startDaysAgo: number): AnswerRecord[] {
  return [...pattern].map((c, i) => ({
    conceptId,
    correct: c === 'y',
    at: new Date(NOW.getTime() - startDaysAgo * 86_400_000 + i * 60_000).toISOString(),
    source: 'practice',
    questionId: `${conceptId}-q${i}`,
    hintsUsed: 0,
    gaveUp: false,
  }));
}

function seed(conceptId: string, score: number, dataPoints = 1): MasteryRecord {
  return { conceptId, score, dataPoints, lastActivity: daysAgo(1) };
}

function build(over: Partial<StudentPictureInput> = {}) {
  return buildStudentPicture({
    profile: profile(),
    mastery: [],
    answers: [],
    activeWeekConceptIds: [],
    now: NOW,
    ...over,
  });
}

const topic = (p: ReturnType<typeof build>, id: string) =>
  p.concepts.find((c) => c.conceptId === id)!;

describe('what counts as evidence', () => {
  it('does not turn a sign-up guess or a lesson that was only read into a weakness', () => {
    const p = build({ mastery: [seed('logarithms', 0.2), seed('derivatives_rules', 0.9)] });
    for (const id of ['logarithms', 'derivatives_rules']) {
      expect(topic(p, id)).toMatchObject({ standing: 'unknown', evidence: 'none', answers: 0 });
    }
    expect(p.isNew).toBe(true);
  });

  it('marks one or two answers as thin and three as solid', () => {
    const p = build({
      answers: [
        ...answers('logarithms', 'n', 1),
        ...answers('derivatives_rules', 'nn', 1),
        ...answers('sequences_geometric', 'nnn', 1),
      ],
    });
    expect(topic(p, 'logarithms').evidence).toBe('thin');
    expect(topic(p, 'derivatives_rules').evidence).toBe('thin');
    expect(topic(p, 'sequences_geometric').evidence).toBe('solid');
    expect(p.isNew).toBe(false);
  });

  it('judges by the latest five answers, so an old bad start is forgotten', () => {
    const p = build({ answers: answers('derivatives_rules', 'nnnnyyyyy', 1) });
    expect(topic(p, 'derivatives_rules')).toMatchObject({
      standing: 'strong',
      answers: 9,
      recent: [true, true, true, true, true],
    });
  });

  it.each([
    ['nynny', 'weak'],
    ['ynyny', 'growing'],
    ['yynyy', 'strong'],
  ])('%s is %s', (pattern, standing) => {
    expect(topic(build({ answers: answers('logarithms', pattern, 1) }), 'logarithms').standing).toBe(
      standing,
    );
  });

  /** The stored average, built the way the site does: four decimals after every answer. */
  const average = (first: number, pattern: string, right = 0.75, wrong = 0.35) => {
    let score = first;
    [...pattern].forEach((c, i) => {
      score = +((score * (i + 1) + (c === 'y' ? right : wrong)) / (i + 2)).toFixed(4);
    });
    return seed('logarithms', score, pattern.length + 1);
  };

  it('uses lesson answers, which are only kept as an average, but not as fact', () => {
    const right = topic(build({ mastery: [average(0.75, 'yyyy')] }), 'logarithms');
    expect(right).toMatchObject({ standing: 'strong', evidence: 'thin', answers: 4, recent: [] });
    const wrong = topic(build({ mastery: [average(0.35, 'nnnn')] }), 'logarithms');
    expect(wrong).toMatchObject({ standing: 'weak', evidence: 'thin', answers: 4 });
  });

  it('never calls a student weak for a low first point, nor strong for a high one', () => {
    for (const first of [0, 0.1, 0.35, 0.5, 0.9, 1]) {
      for (const n of [1, 2, 3, 5, 10]) {
        for (const [right, wrong] of [
          [0.75, 0.35],
          [0.7, 0.3],
        ] as const) {
          const of = (pattern: string) =>
            topic(build({ mastery: [average(first, pattern, right, wrong)] }), 'logarithms').standing;
          expect(['weak'], `all right, first ${first}, n ${n}`).not.toContain(of('y'.repeat(n)));
          expect(['strong', 'growing'], `all wrong, first ${first}, n ${n}`).not.toContain(
            of('n'.repeat(n)),
          );
        }
      }
    }
  });

  it('says nothing when a test overwrote the average with a number answers cannot make', () => {
    const p = build({ mastery: [seed('logarithms', 1, 6)] });
    expect(topic(p, 'logarithms')).toMatchObject({ standing: 'unknown', evidence: 'none' });
  });

  it('does not let one recorded answer overturn many lesson answers', () => {
    const p = build({
      mastery: [average(0.75, 'yyyyyyyyn')],
      answers: answers('logarithms', 'n', 0),
    });
    expect(topic(p, 'logarithms')).toMatchObject({ standing: 'strong', evidence: 'thin' });
  });

  it('is not fooled by the decimals the database drops', () => {
    // 7 of 9 right after a perfect test score: growing, not strong.
    const p = build({ mastery: [average(1, 'nyyyyyyyn')] });
    expect(topic(p, 'logarithms').standing).toBe('growing');
  });

  it('is not sure of recorded answers that the average rules out, either way', () => {
    const old = build({
      mastery: [average(0.35, 'nnnyyyyyyyyyy')],
      answers: answers('logarithms', 'nnn', 9),
    });
    expect(topic(old, 'logarithms')).toMatchObject({ standing: 'weak', evidence: 'thin' });
    const improved = build({
      mastery: [average(0.35, 'nnnnnnnnnnnyyyyy')],
      answers: answers('logarithms', 'yyyyy', 0),
    });
    expect(topic(improved, 'logarithms')).toMatchObject({ standing: 'strong', evidence: 'thin' });
  });

  it('is as quick to trust a good start as a bad one', () => {
    for (const [pattern, standing] of [
      ['yyy', 'strong'],
      ['nnn', 'weak'],
    ] as const) {
      const p = build({
        mastery: [average(0.35, pattern)],
        answers: answers('logarithms', pattern, 0),
      });
      expect(topic(p, 'logarithms')).toMatchObject({ standing, evidence: 'solid' });
    }
  });

  it('does not lend the weight of lesson answers to one recorded answer', () => {
    const p = build({ mastery: [average(0.5, 'yynny')], answers: answers('logarithms', 'n', 0) });
    expect(topic(p, 'logarithms')).toMatchObject({ evidence: 'thin', answers: 5 });
  });
});

describe('which topics belong to the student', () => {
  it('keeps physics and university topics away from a 3-unit student', () => {
    const p = build({
      profile: profile({
        points_group: '3pt',
        personality_profile: { goal_key: 'bagrut_math_3' },
      }),
      answers: [...answers('newton_laws', 'nnn', 1), ...answers('uni_limits', 'nnn', 1)],
      activeWeekConceptIds: ['functions_linear', 'integrals_techniques'],
    });
    const ids = p.concepts.map((c) => c.conceptId);
    expect(ids).toContain('functions_linear');
    for (const id of ['newton_laws', 'uni_limits', 'integrals_techniques']) {
      expect(ids).not.toContain(id);
    }
    expect(p.thisWeek).toEqual(['functions_linear']);
    expect(p.recentMistakes).toEqual([]);
  });

  it('finds the track of an adult, whose goal does not name the units', () => {
    const p = build({
      profile: profile({ points_group: '4pt', personality_profile: { goal_key: 'bagrut_math' } }),
    });
    expect(p.goalKey).toBe('bagrut_math_4');
    expect(p.scope.length).toBeGreaterThan(0);
  });

  it('follows the goal text when a plan change left an old key behind', () => {
    const p = build({ profile: profile({ goal: 'חדו״א 1' }) });
    expect(p.goalKey).toBe('calculus1');
  });

  it('knows on-track topics that only the lesson list has', () => {
    const p = build({
      answers: [...answers('complex_numbers', 'n', 1), ...answers('q17', 'n', 1)],
      activeWeekConceptIds: ['limits_at_infinity'],
    });
    expect(p.scope).not.toContain('complex_numbers');
    expect(topic(p, 'complex_numbers')).toMatchObject({ standing: 'weak', evidence: 'thin' });
    expect(p.thisWeek).toEqual(['limits_at_infinity']);
    // A mock exam stores its question ids as topics.
    expect(p.concepts.some((c) => c.conceptId === 'q17')).toBe(false);
    expect(p.recentMistakes.map((m) => m.conceptId)).toEqual(['complex_numbers']);
  });

  it('reads the integrals topic of an older plan as the two school topics it stood for', () => {
    const old = { activeWeekConceptIds: ['integrals_applications'] };
    const both = ['areas_between_curves', 'integrals_polynomial_rational'];
    expect(build({ ...old, activeWeekNumber: 9 }).thisWeek).toEqual(both);

    const four = profile({
      goal: 'Bagrut Math 4 units', points_group: '4pt', personality_profile: { goal_key: 'bagrut_math_4' },
    });
    expect(build({ ...old, activeWeekNumber: 9, profile: four }).thisWeek).toEqual(both);
    // Too early for a beginner, as in the weekly test.
    const early = { activeWeekConceptIds: ['arithmetic', 'integrals_applications'], profile: four };
    expect(build({ ...early, activeWeekNumber: 1 }).thisWeek).toEqual(['arithmetic']);
  });

  it('leaves out answered topics that are outside the 5-unit exams, but not at university', () => {
    const work = {
      answers: answers('integrals_techniques', 'nnn', 1),
      activeWeekConceptIds: ['sequences_arithmetic', 'integrals_trigonometric'],
    };
    const school = build(work);
    expect(school.pointsGroup).toBe('5pt');
    expect(school.concepts.map((c) => c.conceptId)).not.toContain('integrals_techniques');
    expect(school.recentMistakes).toEqual([]);
    expect(school.thisWeek).toEqual(['integrals_trigonometric']);
    expect(build({ answers: answers('uni_integration_techniques', 'n', 1) }).recentMistakes).toEqual([]);
    // The lesson a 5-unit student opens for arithmetic sequences, cut from the 2027 exams.
    expect(build({ activeWeekConceptIds: ['sequences_arithmetic__4pt'] }).thisWeek).toEqual([]);

    const prep = build({
      ...work,
      profile: profile({ personality_profile: { goal_key: 'university_prep' } }),
    });
    expect(topic(prep, 'integrals_techniques').standing).toBe('weak');
    expect(prep.thisWeek).toContain('sequences_arithmetic');
  });

  it.each(['3pt', '4pt', '5pt'])('sees work on every examined topic of the %s page', (track) => {
    const school = profile({
      points_group: track,
      personality_profile: { goal_key: `bagrut_math_${track[0]}` },
    });
    const ids = getCategoryById(`high_school_math_${track}`)!.concept_ids.filter(
      (id) => !isHeldOut(id, track),
    );
    expect(ids.length).toBeGreaterThan(15);
    for (const id of ids) {
      const p = build({ profile: school, answers: answers(id, 'n', 1) });
      expect(p.recentMistakes.length, id).toBe(1);
    }
  });

  it('knows Calculus 1 lessons that the topic list leaves out', () => {
    const p = build({
      profile: profile({ personality_profile: { goal_key: 'calculus1' } }),
      mastery: [seed('taylor_formula', 0.35, 5), seed('derivatives_implicit', 0.35, 5)],
      answers: answers('newton_laws', 'n', 1),
    });
    // The goal decides the track, also when an old units group was left behind.
    expect(p.pointsGroup).toBe('calc1');
    expect(p.isNew).toBe(false);
    expect(topic(p, 'taylor_formula').standing).toBe('weak');
    expect(topic(p, 'derivatives_implicit').standing).toBe('weak');
    expect(topic(p, 'newton_laws')).toBeUndefined();
  });

  it('keeps to known topics in their subjects when there is no goal or track', () => {
    const p = build({
      profile: profile({ goal: '', points_group: null, personality_profile: {} }),
      answers: ['logarithms', 'newton_laws', 'q17'].flatMap((id) => answers(id, 'n', 1)),
    });
    expect(p.concepts.map((c) => c.conceptId)).toEqual(['logarithms']);
    const noSubjects = build({
      profile: profile({ goal: '', points_group: null, subjects: [], personality_profile: {} }),
      answers: answers('q17', 'n', 1),
    });
    expect(noSubjects.concepts).toEqual([]);
  });

  it('claims no topic when the profile could not be read, and does not call them new', () => {
    const p = build({ profile: null, answers: answers('logarithms', 'nnn', 1) });
    expect(p).toMatchObject({ concepts: [], recentMistakes: [], isNew: false });
  });

  it('claims nothing about a visitor without a profile', () => {
    expect(build({ profile: null })).toMatchObject({
      goalKey: null,
      scope: [],
      concepts: [],
      isNew: true,
    });
  });
});

describe('mistakes, reviews and how they learn', () => {
  it('uses one id for a topic in the list and in the mistakes', () => {
    const p = build({ answers: answers('logarithms__5pt', 'n', 1) });
    expect(p.recentMistakes[0]!.conceptId).toBe('logarithms');
    expect(topic(p, 'logarithms').answers).toBe(1);
  });

  it('does not ask for a review of a topic they just did a lesson on', () => {
    const p = build({
      answers: answers('logarithms', 'yyyyy', 20),
      mastery: [seed('logarithms', 0.75, 9)],
    });
    expect(topic(p, 'logarithms')).toMatchObject({ standing: 'strong', reviewDue: false });
  });

  it('skips an exam date that has passed', () => {
    const exam = (next: string | null, final: string | null) =>
      build({ profile: profile({ next_test_date: next, final_goal_date: final }) }).examDate;
    expect(exam('2027-01-20', '2027-05-20')).toBe('2027-01-20');
    expect(exam('2027-06-01', '2027-05-20')).toBe('2027-05-20');
    expect(exam('2026-12-01', '2027-05-20')).toBe('2027-05-20');
    expect(exam('2026-12-01', null)).toBeNull();
  });
  it('lists mistakes newest first, with names in both languages', () => {
    const p = build({
      answers: [...answers('derivatives_rules', 'n', 5), ...answers('logarithms', 'yn', 1)],
    });
    expect(p.recentMistakes.map((m) => m.questionId)).toEqual([
      'logarithms-q1',
      'derivatives_rules-q0',
    ]);
    for (const m of p.recentMistakes) {
      expect(m.nameHe).toMatch(/[\u0590-\u05FF]/);
      expect(m.nameEn).toMatch(/[A-Za-z]/);
    }
  });

  it("never shows a topic with another track's level in its name", () => {
    for (const goal_key of ['bagrut_math_3', 'bagrut_math_4', 'bagrut_math_5', 'bagrut_physics']) {
      const p = build({ profile: profile({ personality_profile: { goal_key } }) });
      for (const c of p.concepts) {
        expect(c.nameHe, c.conceptId).toMatch(/[\u0590-\u05FF]/);
        expect(`${c.nameHe} ${c.nameEn}`, c.conceptId).not.toMatch(/\d\s*(יח|pt|-?units?\b)/i);
      }
    }
  });

  it('asks for a review of a strong topic after a week, not before', () => {
    const due = (days: number) =>
      topic(build({ answers: answers('logarithms', 'yyyyy', days) }), 'logarithms').reviewDue;
    expect(due(6)).toBe(false);
    expect(due(8)).toBe(true);
  });

  it('reports sign-up answers and what hints did, without guessing', () => {
    const hinted = answers('logarithms', 'yynn', 1).map((a, i) => ({
      ...a,
      hintsUsed: 1,
      gaveUp: i === 3,
    }));
    expect(build({ answers: hinted }).howTheyLearn).toEqual({
      style: 'practice_first',
      attentionMinutes: 20,
      tutorMode: 'direct',
      anxiety: 8,
      afterHint: { answers: 3, correct: 2 },
      gaveUp: 1,
    });
    const unsure = build({ profile: profile({ preferred_style: null, attention_span: null }) });
    expect(unsure.howTheyLearn).toMatchObject({ style: null, attentionMinutes: null });
  });
});

describe('reading stored answers', () => {
  const entry = {
    item_id: 'i',
    concept_id: 'logarithms',
    kind: 'open',
    difficulty: 'medium',
    correct: false,
    process_score: 0,
    gave_up: false,
    stem_en: '',
    stem_he: '',
  };

  it('skips answers the checker could not grade', () => {
    const at = daysAgo(1);
    expect(answersFromPractice([{ attempt_log: [{ ...entry, ungraded: true }, entry], at }])).toEqual([
      {
        conceptId: 'logarithms',
        correct: false,
        at,
        source: 'practice',
        questionId: null,
        hintsUsed: null,
        gaveUp: false,
        question: null,
      },
    ]);
  });

  it('places an answer without a time before the ones that have one', () => {
    const got = answersFromPractice([
      { attempt_log: [entry, { ...entry, at: daysAgo(3) }], at: daysAgo(1) },
    ]);
    expect(got.map((a) => a.at)).toEqual([daysAgo(3), daysAgo(3)]);
  });

  it('skips test items without a score and does not keep what the student wrote', () => {
    const got = answersFromTests([
      {
        questions: [
          { id: 'a', topic: 'logarithms' },
          { id: 'b', topic: 'logarithms' },
        ],
        item_scores: { a: 0.6 },
        at: daysAgo(1),
      },
    ]);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ questionId: 'a', correct: true, source: 'test' });
  });
});

it.each(['bagrut_math_3', 'bagrut_math_4', 'bagrut_math_5', 'calculus1'])(
  'puts foundations first for %s, also when a base is not on the list',
  (goal_key) => {
    const { scope } = build({ profile: profile({ personality_profile: { goal_key } }) });
    const needs = new Map(kg.concepts.map((c) => [c.id, c.prerequisites]));
    const allNeeds = (id: string): string[] =>
      (needs.get(id) ?? []).flatMap((p) => [p, ...allNeeds(p)]);
    const early = scope.flatMap((id, i) =>
      allNeeds(id)
        .filter((p) => scope.indexOf(p) > i)
        .map((p) => `${id} before ${p}`),
    );
    expect(early).toEqual([]);
    expect(scope.length).toBeGreaterThan(10);
  },
);
