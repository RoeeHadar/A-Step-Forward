/** The site's ready questions, read as a teacher's test would use them: every course and topic. */
import { describe, expect, it, vi } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import type { LessonQuestionRow } from './neon-db';
import {
  isUntouched,
  questionProblem,
  QUESTION_KINDS,
  type QuestionAsk,
  type TestQuestion,
} from './teacher-test';
import {
  ASKS_TO_DRAW,
  bankQuestion,
  examplesOf,
  LESSON_KINDS,
  mixOptions,
  solutionReaches,
  words,
  type LessonQuestion,
} from './teacher-test-bank';
import { courseChoices } from './teacher-test-students';
import { resolveVariantLessonId } from './lesson-concept-resolve';

vi.mock('server-only', () => ({}));

const lessons = bundle as unknown as Record<string, { questions: LessonQuestionRow[] }>;
const courses = courseChoices(new Map());
const lessonsOf = (topic: string, group: string): LessonQuestion[] => {
  const lesson = lessons[resolveVariantLessonId(topic, group)] ?? lessons[topic];
  return (lesson?.questions ?? [])
    .filter((q) => LESSON_KINDS.includes(q.kind))
    .map((q) => ({ ...q, concept_id: topic }));
};
const ask = (extra: Partial<QuestionAsk>): QuestionAsk => ({
  kind: 'full',
  topic: 'newton_laws',
  level: 'exam',
  points: 10,
  focus: '',
  ...extra,
});
const pick = (a: QuestionAsk, group = 'hs_physics', extra: object = {}) =>
  bankQuestion({
    ask: a,
    lang: 'he',
    group,
    known: [],
    lessons: lessonsOf(a.topic!, group),
    seed: 's',
    ...extra,
  });

describe('ready questions', () => {
  it('can all be sent as they are, in both languages, and never ask to draw', () => {
    const counts: Record<string, Record<string, number>> = {};
    for (const { group, topics } of courses) {
      for (const { id: topic } of topics) {
        for (const kind of QUESTION_KINDS) {
          for (const level of ['easy', 'exam', 'hard'] as const) {
            for (const lang of ['he', 'en'] as const) {
              const known: Array<{ id: string; stem: string }> = [];
              for (let i = 0; i < 4; i += 1) {
                const q = pick(ask({ kind, topic, level }), group, { lang, known, seed: `${i}` });
                if (!q) continue;
                known.push(q);
                expect(questionProblem(q), `${q.id} ${q.stem}`).toBeNull();
                expect(ASKS_TO_DRAW.test(q.stem + q.parts.map((p) => p.body).join(' '))).toBe(
                  false,
                );
                expect(q.parts.reduce((s, p) => s + p.points, 0)).toBe(10);
                expect(q.parts.length > 1).toBe(kind === 'full');
                expect(Boolean(q.options)).toBe(kind === 'choice' || kind === 'truefalse');
                const cell = (counts[`${group} ${kind}`] ??= { easy: 0, exam: 0, hard: 0 });
                if (lang === 'he') cell[level]! += 1;
              }
            }
          }
        }
      }
    }
    if (process.env.SHOW_COUNTS) console.table(counts);
    // Full exam questions were filed under no topic, so nobody could get one.
    expect(counts['hs_physics full']!.exam).toBeGreaterThanOrEqual(15);
  });

  it('keep the lesson’s right answer after mixing, not always in one place', () => {
    const places = new Set<number>();
    let seen = 0;
    for (const { id: topic } of courses.find((c) => c.group === 'hs_physics')!.topics) {
      const q = pick(ask({ kind: 'choice', level: 'easy', topic }));
      if (!q) continue;
      const source = lessonsOf(topic, 'hs_physics').find((x) => x.id === q.id)!;
      expect(q.options![q.correct!]).toBe(source.options_he![source.correct_index!]!.trim());
      expect([...q.options!].sort()).toEqual(source.options_he!.map((o) => o.trim()).sort());
      places.add(q.correct!);
      seen += 1;
    }
    expect(seen).toBeGreaterThan(25);
    expect(places.size).toBe(4);
    expect(mixOptions('r', ['a', 'b'], '1')).toEqual(mixOptions('r', ['a', 'b'], '1'));
  });

  it('mix true statements with false ones', () => {
    const got = [0, 1].map(
      (want) =>
        Array.from({ length: 40 }, (_, i) =>
          pick(ask({ kind: 'truefalse', level: 'easy', topic: 'kinematics_1d' }), 'hs_physics', {
            seed: `${i}`,
          }),
        ).filter((q) => q?.correct === want).length,
    );
    expect(got[0]).toBeGreaterThan(8);
    expect(got[1]).toBeGreaterThan(8);
  });

  it('show the model no request for a drawing, which it may not write', () => {
    const shown = courses.flatMap((c) =>
      c.topics.flatMap((t) => examplesOf(t.id, { group: c.group, lang: 'he', lessons: [] })),
    );
    expect(shown.length).toBeGreaterThan(20);
    expect(shown.filter((e) => ASKS_TO_DRAW.test(e))).toEqual([]);
    expect(shown.filter((e) => !e.trim())).toEqual([]);
  });

  it('leave to the model what they are not: too easy, too exact, or already met', () => {
    // The lesson calls some of these "hard", and each puts numbers into one formula.
    expect(pick(ask({ kind: 'short', level: 'easy' }))).not.toBeNull();
    expect(pick(ask({ kind: 'short', level: 'exam' }))).toBeNull();
    expect(pick(ask({ kind: 'choice', level: 'hard' }))).toBeNull();
    expect(pick(ask({ focus: 'two blocks and a pulley' }))).toBeNull();
    const first = pick(ask({}))!;
    const other = pick(ask({}), 'hs_physics', { known: [{ id: 'x', stem: first.stem }] });
    expect(other?.id).not.toBe(first.id);
  });

  it('say so when a rubric counts another number of points', () => {
    const q = pick(ask({ points: 12 }))!;
    expect(q.parts.reduce((s, p) => s + p.points, 0)).toBe(12);
    if (/\d/.test(q.rubric)) expect(q.rubric).toContain('שווה 12');
  });

  it('compare a solution with the number marked right', () => {
    expect(solutionReaches('**תשובה:** $5\\times10^{4}=50000$', 50000)).toBe(true);
    expect(solutionReaches('$\\dfrac{3}{4}$', 0.75)).toBe(true);
    expect(solutionReaches('$8\\times10^{-6}$', 8e-6)).toBe(true);
    expect(solutionReaches('**תשובה:** $24$', 42)).toBe(false);
  });

  it('leave out a lesson question whose explanation points at an option by its letter', () => {
    const topic = 'functions_linear';
    const [mcq] = lessonsOf(topic, '3pt').filter((q) => q.kind === 'mcq');
    const from = (he: string) =>
      pick(ask({ kind: 'choice', level: 'easy', topic }), '3pt', {
        lessons: [{ ...mcq!, explanation_he: he }],
      });
    expect(from('השיפוע הוא $3$, והנקודה A נמצאת על הישר.')).not.toBeNull();
    for (const he of [
      'אפשרות ג מחליפה סימן',
      'Option C says −3',
      'B forgets a term; C flips a sign',
    ]) {
      expect(from(he), he).toBeNull();
    }
  });

  it('take away "number only", which hides the steps from the teacher', () => {
    const q = pick(ask({ kind: 'short', level: 'easy', topic: 'capacitors_parallel_plate' }))!;
    expect(words(q.stem)).not.toContain('מספר בלבד');
  });
});

describe('a question that another was asked for in place of', () => {
  const q: TestQuestion = {
    id: 'a',
    topic: null,
    stem: 's',
    parts: [{ label: 'א', body: '', points: 5 }],
    solution: 'x',
    rubric: '',
    source: 'ai',
    checked: false,
  };
  it('stays when the teacher wrote, approved or deleted it meanwhile', () => {
    expect(isUntouched({ ...q, checked: true, solution: 'from its check' }, q)).toBe(true);
    for (const now of [
      undefined,
      { ...q, approved: true },
      { ...q, source: 'own' as const },
      { ...q, stem: 'other' },
      { ...q, id: 'b' },
    ]) {
      expect(isUntouched(now, q)).toBe(false);
    }
    const own = { ...q, source: 'own' as const };
    expect(isUntouched({ ...own, solution: 'y' }, own)).toBe(false);
  });
});
