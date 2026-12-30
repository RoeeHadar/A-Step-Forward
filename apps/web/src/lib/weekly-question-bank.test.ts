import { describe, expect, it } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import kg from './kg-data.json';
import { listExamStyleItems } from './exam-style-corpus';
import { resolveConceptAlias } from './concept-aliases';
import {
  pickAuthoredQuestions,
  questionFitsLevel,
  type LessonBankQuestion,
  type PickAuthoredInput,
} from './weekly-question-bank';

const byId = (kg as unknown as {
  byId: Record<string, { points_levels: string[]; prerequisites: string[] }>;
}).byId;
const lessons = bundle as unknown as Record<
  string,
  { questions: Omit<LessonBankQuestion, 'concept_id'>[] }
>;
const questionsFor = (ids: string[]): LessonBankQuestion[] =>
  ids.flatMap((id) =>
    ((lessons[id] ?? lessons[resolveConceptAlias(id)])?.questions ?? []).map((q) => ({
      ...q,
      concept_id: id,
    })),
  );

function pick(conceptIds: string[], over: Partial<PickAuthoredInput> = {}) {
  return pickAuthoredQuestions({
    conceptIds,
    prerequisitesOf: (id) => byId[id]?.prerequisites ?? [],
    goalKey: 'bagrut_math_5',
    pointsGroup: '5pt',
    examItems: listExamStyleItems(),
    lessonQuestions: questionsFor(conceptIds),
    count: 4,
    rotation: 0,
    ...over,
  });
}

describe('pickAuthoredQuestions on the real question bank', () => {
  it.each([
    ['3pt', 'bagrut_math_3'],
    ['4pt', 'bagrut_math_4'],
    ['5pt', 'bagrut_math_5'],
    ['hs_physics', 'bagrut_physics'],
  ])('has a question ready without AI for every %s topic', (level, goalKey) => {
    const topics = Object.keys(byId).filter((id) => byId[id]!.points_levels.includes(level));
    expect(topics.length).toBeGreaterThan(20);
    const empty = topics.filter((id) => pick([id], { goalKey, pointsGroup: level }).length === 0);
    expect(empty).toEqual([]);
  });

  it('asks only about topics of the week, and about each of them', () => {
    const week = ['logarithms', 'sequences_geometric', 'derivatives_rules'];
    const picks = pick(week);
    expect(picks).toHaveLength(4);
    expect(new Set(picks.map((p) => p.concept_id))).toEqual(new Set(week));
  });

  it('leaves out exam items that also need a topic not learned yet', () => {
    // exam_5pt_mix_03 needs logarithms and also integrals.
    const picks = pick(['logarithms'], { count: 50 });
    const exam = picks.flatMap((p) => (p.source === 'exam_corpus' ? [p.item.id] : []));
    expect(exam).toEqual(['exam_5pt_log_01']);
  });

  it('gives different questions on a retake and the same ones on a second click', () => {
    const ids = (rotation: number) => pick(['logarithms'], { rotation, count: 2 }).map((p) => p.item.id);
    expect(ids(0)).toEqual(ids(0));
    expect(ids(1).filter((id) => ids(0).includes(id))).toEqual([]);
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
    ['above the learner’s level', { points_level_min: '5pt' }],
    ['university level', { points_level_min: 'uni' }],
  ])('%s', (_name, change) => {
    const picks = pick(['logarithms'], {
      examItems: [],
      pointsGroup: '4pt',
      goalKey: 'bagrut_math_4',
      lessonQuestions: [good, { ...good, ...change, id: 'bad' }],
    });
    expect(picks.map((p) => p.item.id)).toEqual(['good']);
  });

  it('keeps a question about a coordinate, which shares its Hebrew word with "lesson"', () => {
    const q = { ...good, stem_he: 'מצאו נקודה בשיעור ה-$x$ שלה הוא 3.' };
    expect(pick(['logarithms'], { examItems: [], lessonQuestions: [q] })).toHaveLength(1);
  });

  it('lets university learners have university questions', () => {
    expect(questionFitsLevel('uni', 'calc1')).toBe(true);
    expect(questionFitsLevel('uni', '5pt')).toBe(false);
    expect(questionFitsLevel('uni', null)).toBe(false);
  });
});
