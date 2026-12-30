import { describe, expect, it } from 'vitest';
import { mockExamIndex } from './mock-exam-catalog';
import type { ConceptPicture, StudentPicture } from './student-picture';
import type { TestAttemptListItem } from './test-attempts';
import { examsForLevel, planTests } from './test-plan';

const topic = (conceptId: string, over: Partial<ConceptPicture> = {}): ConceptPicture => ({
  conceptId,
  nameEn: conceptId,
  nameHe: null,
  standing: 'unknown',
  evidence: 'none',
  answers: over.recent?.length ?? 0,
  recent: [],
  lastAnswerAt: over.recent ? '2026-12-20T10:00:00.000Z' : null,
  reviewDue: false,
  ...over,
});
const well = (id: string) =>
  topic(id, { standing: 'strong', evidence: 'solid', recent: [true, true, true] });
const week = { id: 'w2', week_number: 2, planId: 'p1' };
const attempt = (over: Partial<TestAttemptListItem> = {}): TestAttemptListItem => ({
  id: 'a1',
  kind: 'weekly_gate',
  plan_id: 'p1',
  week_num: 2,
  score: 0.9,
  passed: true,
  pass_threshold: 0.75,
  weak_concepts: [],
  question_count: 3,
  created_at: '2026-12-28T10:00:00.000Z',
  grading_status: 'complete',
  ...over,
});
function plan(
  concepts: ConceptPicture[],
  over: Partial<Parameters<typeof planTests>[0]> & { thisWeek?: string[]; group?: string; attentionMinutes?: number | null } = {},
) {
  const { thisWeek = [], group = '5pt', attentionMinutes = null, ...rest } = over;
  return planTests({
    picture: {
      pointsGroup: group,
      scope: concepts.map((c) => c.conceptId),
      thisWeek,
      concepts,
      howTheyLearn: { attentionMinutes },
    } as unknown as StudentPicture,
    week: null,
    attempts: [],
    exams: mockExamIndex,
    minutesPerQuestion: 22,
    testable: (ids) => ids,
    ...rest,
  });
}

describe('the test that comes first', () => {
  const concepts = [well('derivatives_rules'), topic('derivatives_chain_rule'), well('logarithms')];
  const thisWeek = ['derivatives_rules', 'derivatives_chain_rule'];

  it("is this week's test, and names what was not practised", () => {
    const { main } = plan(concepts, { week, thisWeek });
    expect(main.kind).toBe('weekly');
    expect(main.action).toEqual({ href: '/quiz/w2?plan_id=p1&week_num=2' });
    expect(main.topics.map((t) => t.id)).toEqual(thisWeek);
    expect(main.practise).toBe('/app/practice?concept=derivatives_chain_rule');
  });

  it.each([
    ['passed', attempt(), 'topics'],
    ['still being checked', attempt({ passed: false, grading_status: 'pending' }), 'topics'],
    ['not passed', attempt({ passed: false, score: 0.4 }), 'weekly'],
    ['of another week', attempt({ week_num: 1 }), 'weekly'],
  ])('after a weekly test %s', (_, a, kind) => {
    expect(plan(concepts, { week, thisWeek, attempts: [a] }).main.kind).toBe(kind);
  });

  it('is a short one on topics that go well, never on one lucky answer', () => {
    const lucky = topic('limits', { standing: 'growing', evidence: 'thin', recent: [true] });
    const { main } = plan([lucky, topic('vectors_2d'), well('logarithms')]);
    expect(main.action).toEqual({ topics: ['logarithms'], minutes: 22 });
    expect(plan([lucky]).main).toMatchObject({
      kind: 'not_yet',
      action: { href: '/app/practice' },
    });
  });

  it.each([
    [20, 1],
    [45, 2],
    [null, 2],
  ])('fits someone who can sit for %s minutes, with one question on each topic it names', (attentionMinutes, n) => {
    const { main } = plan(['logarithms', 'limits_intro', 'derivatives_rules'].map(well), { attentionMinutes });
    expect(main.topics).toHaveLength(n);
    expect(main.action).toMatchObject({ minutes: n * 22 });
  });

  it('never offers a topic the test builder would swap for another', () => {
    const testable = (ids: string[]) => ids.filter((id) => id !== 'complex_numbers');
    const both = plan([well('complex_numbers'), well('logarithms')], {
      testable,
    }).main;
    expect(both.topics.map((t) => t.id)).toEqual(['logarithms']);
    expect(both.action).toEqual({ topics: ['logarithms'], minutes: 22 });

    expect(plan([well('complex_numbers')], { testable }).main.kind).toBe('not_yet');
    const linked = plan([well('logarithms')], {
      testable,
      arrivedWith: ['complex_numbers'],
    });
    expect(linked.main.topics.map((t) => t.id)).toEqual(['logarithms']);
  });

  it('leaves such a topic out of the bigger test too', () => {
    const ids = ['derivatives_rules', 'derivatives_chain_rule', 'derivatives_intro', 'limits_intro'];
    const area = plan(ids.map(well), {
      testable: (all) => all.filter((id) => id !== 'limits_intro'),
    }).steps.find((s) => s.kind === 'area');
    expect(area?.action).toMatchObject({ topics: ids.slice(0, 3) });
    expect(area?.total).toBe(3);
  });

  it('is on the topics of the page the student came from', () => {
    const { main } = plan(concepts, { week, thisWeek, arrivedWith: ['limits', 'logarithms'] });
    expect(main.action).toEqual({ topics: ['limits', 'logarithms'], minutes: 44 });
  });
});

describe('the bigger tests', () => {
  it('say what is missing and stay open', () => {
    const { steps } = plan([
      well('derivatives_rules'),
      well('derivatives_intro'),
      topic('derivatives_chain_rule'),
      topic('vectors_2d'),
    ]);
    expect(steps.map((s) => [s.kind, s.ready, s.total, s.early])).toEqual([
      ['area', 2, 3, true],
      ['full', 2, 4, true],
    ]);
    expect(steps[0]!.note.he).toContain('כלל השרשרת');
    expect(steps[0]!.action).toMatchObject({ minutes: 66 });
  });

  it("are only at the student's level", () => {
    const subjects = (group: string | null) => [
      ...new Set(examsForLevel(mockExamIndex, group).map((e) => e.subject)),
    ];
    expect(subjects('4pt')).toEqual(['high_school_math_4pt']);
    expect(subjects('calc1')).toEqual(['calculus_1']);
    expect(subjects(null).length).toBeGreaterThan(5);
    expect(plan([topic('limits')], { group: 'unknown' }).steps).toEqual([]);
  });
});

describe('past tests', () => {
  it('hide a score until it is released, and never show a question id as a topic', () => {
    const { past } = plan([], {
      attempts: [
        attempt({ score: 0.5, grading_status: 'needs_human', weak_concepts: ['limits'] }),
        attempt({ score: 0.825, weak_concepts: ['q-17', 'derivatives_rules'] }),
        attempt({ kind: 'custom_quiz', week_num: null }),
      ],
    });
    expect(past.map((t) => [t.score, t.fix.length, t.title.en])).toEqual([
      [null, 0, 'Week 2 test'],
      [83, 1, 'Week 2 test'],
      [90, 0, 'Short test'],
    ]);
  });
});
