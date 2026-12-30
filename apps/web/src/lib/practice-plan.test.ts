import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import frontiers from './goal-frontiers.generated.json';
import { resolveVariantLessonId } from './lesson-concept-resolve';
import {
  checkTopic,
  fitsLevel,
  levelFor,
  levelsToTry,
  nextStep,
  pickQuestion,
  practiceOffers,
  questionKey,
  sessionDone,
  showsExample,
  stemKey,
  stepsFor,
  topicStatus,
  usableForPractice,
  type BankQuestion,
  type LoggedAnswer,
} from './practice-plan';
import type { ConceptPicture, StudentPicture } from './student-picture';

const NOW = new Date('2026-12-30T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

const topic = (conceptId: string, over: Partial<ConceptPicture> = {}): ConceptPicture => ({
  conceptId,
  nameEn: conceptId,
  nameHe: `נושא ${conceptId}`,
  standing: 'unknown',
  evidence: 'none',
  answers: over.recent?.length ?? 0,
  recent: [],
  lastAnswerAt: over.recent ? daysAgo(1) : null,
  reviewDue: false,
  ...over,
});
const T = true;
const F = false;
const weak = (id: string, over: Partial<ConceptPicture> = {}) =>
  topic(id, { standing: 'weak', evidence: 'solid', recent: [F, T, F, F, T], ...over });
const strong = (id: string, over: Partial<ConceptPicture> = {}) =>
  topic(id, { standing: 'strong', evidence: 'solid', recent: [T, T, T, T, T], ...over });

const picture = (
  concepts: ConceptPicture[],
  thisWeek: string[] = [],
  attentionMinutes: number | null = 20,
): StudentPicture => ({
  goalKey: 'bagrut_math_5',
  pointsGroup: '5pt',
  examDate: null,
  scope: concepts.map((c) => c.conceptId),
  thisWeek,
  concepts,
  recentMistakes: [],
  howTheyLearn: {
    style: null,
    attentionMinutes,
    tutorMode: null,
    anxiety: null,
    afterHint: { answers: 0, correct: 0 },
    gaveUp: 0,
  },
  isNew: false,
});
const offers = (...args: Parameters<typeof picture>) => practiceOffers(picture(...args), NOW)!;

describe('which topic is offered', () => {
  it("puts this week's weak topic before other weak topics, and says what was measured", () => {
    const { main } = offers(
      [weak('a', { lastAnswerAt: daysAgo(0) }), weak('b'), topic('c')],
      ['b'],
    );
    expect(main.conceptId).toBe('b');
    expect(main.reason.he).toContain('ב-3 מתוך 5');
    expect(main).toMatchObject({ items: 6, minutes: 20 });
  });

  it('calls one mistake a mistake, not a weakness', () => {
    const { main } = offers([weak('a', { evidence: 'thin', recent: [F] })]);
    expect(main.reason.he).toContain('עוד מוקדם לדעת');
  });

  it('says it is guessing when only lesson averages stand behind it', () => {
    const { main } = offers([weak('a', { evidence: 'thin', recent: [], answers: 4 })]);
    expect(main.reason.he).toContain('הערכה');
  });

  it('offers at most three others, each a different choice, never topics far ahead', () => {
    const later = Array.from({ length: 30 }, (_, i) => topic(`later${i}`));
    const { main, others } = offers(
      [strong('old', { lastAnswerAt: daysAgo(12), reviewDue: true }), weak('a'), ...later],
      [],
    );
    expect(main.conceptId).toBe('a');
    expect(others.map((o) => [o.kind, o.conceptId, o.items])).toEqual([
      ['short', 'a', 3],
      ['review', 'old', 3],
      ['other', 'later0', 6],
    ]);
    expect(others[1]!.reason.he).toContain('12 ימים');
  });

  it('reviews the most advanced topic that went well, not the first basics', () => {
    const { others } = offers([strong('fractions'), strong('chain rule'), weak('a')], []);
    expect(others.find((o) => o.kind === 'review')?.conceptId).toBe('chain rule');
  });

  it('does not say that two old answers went well', () => {
    const c = topic('a', {
      standing: 'strong',
      evidence: 'thin',
      recent: [T, T],
      lastAnswerAt: daysAgo(8),
      reviewDue: true,
    });
    expect(offers([c], []).main.reason.en).toContain('Worth checking');
    expect(topicStatus(c).en).toBe('Too early to tell');
  });

  it('offers no review of a topic that only seems to go well', () => {
    const { others } = offers([strong('old', { evidence: 'thin' }), weak('a')], []);
    expect(others.some((o) => o.kind === 'review')).toBe(false);
  });

  it('moves on to the next topic when everything so far is strong', () => {
    const { main } = offers([topic('skipped'), strong('a'), strong('b'), topic('c'), topic('d')]);
    expect(main.conceptId).toBe('c');
  });

  it('gives a longer session only to someone who asked for longer ones', () => {
    expect(offers([weak('a')], [], 45).main.items).toBe(8);
    expect(offers([weak('a')], [], null).main.items).toBe(6);
  });

  it('offers nothing without topics', () => {
    expect(practiceOffers(picture([]), NOW)).toBeNull();
  });
});

describe('the order and level inside a session', () => {
  const log = (s: string) => [...s].map((c) => ({ concept_id: 'a', correct: c === 'y' }));

  it('ends with an exam question, and asks about a missed step right away', () => {
    expect(stepsFor(6)).toEqual(['warmup', 'example', 'focus', 'alone', 'review', 'exam']);
    expect(nextStep(6, [])).toBe('warmup');
    expect(nextStep(6, log('yy'))).toBe('focus');
    expect(nextStep(6, log('yn'))).toBe('repair');
    expect(nextStep(6, log('yyyyy'))).toBe('exam');
    for (const n of [3, 6, 8]) expect(stepsFor(n)).toHaveLength(n);
  });

  it('does not repair a repair, nor an answer nobody checked', () => {
    const wrong = { concept_id: 'a', correct: false };
    expect(nextStep(6, [wrong, { ...wrong, step: 'repair' }])).toBe('example');
    expect(nextStep(6, [{ concept_id: 'a', correct: false, ungraded: true }])).toBe('example');
  });

  it('adds one repair for every three questions at most, and none after the last', () => {
    const wrong: LoggedAnswer = { concept_id: 'a', correct: false };
    const repaired: LoggedAnswer[] = [wrong, { ...wrong, step: 'repair' }];
    expect(nextStep(3, [...repaired, wrong])).toBe(stepsFor(3).at(-1));
    expect(nextStep(6, [...repaired, wrong])).toBe('repair');
    expect(sessionDone(3, [...repaired, wrong])).toBe(false);
    expect(sessionDone(3, [...repaired, wrong, wrong])).toBe(true);
  });

  it('starts by how the topic is going, and bends to the answers', () => {
    expect(levelFor('warmup', 'weak', [])).toBe('easy');
    expect(levelFor('warmup', 'strong', [])).toBe('medium');
    expect(levelFor('exam', 'strong', [])).toBe('hard');
    expect(levelFor('exam', 'strong', [F, F])).toBe('medium');
    expect(levelFor('focus', 'weak', [T, T, T])).toBe('hard');
    expect(levelFor('warmup', 'weak', [F, F])).toBe('easy');
  });

  it('ends a topic that is not steady with an exam question within reach', () => {
    for (const standing of ['weak', 'unknown'] as const) {
      expect(levelFor('exam', standing, [T, F])).toBe('medium');
      expect(levelFor('exam', standing, [T, T, T])).toBe('hard');
    }
  });

  it('eases off after one mistake for a student who said maths makes them anxious', () => {
    expect(levelFor('focus', 'weak', [T, F], 8)).toBe('easy');
    expect(levelFor('focus', 'weak', [T, F], 3)).toBe('medium');
    expect(levelFor('focus', 'weak', [T, F], null)).toBe('medium');
    expect(levelFor('focus', 'weak', [], 8)).toBe('medium');
  });

  it('opens the solved example by what they said, until their answers say otherwise', () => {
    const open = (style: 'theory_first' | 'practice_first' | null, recent: boolean[]) =>
      (['warmup', 'example', 'focus', 'alone'] as const).filter((s) => showsExample(s, style, recent));
    expect(open(null, [T])).toEqual(['example']);
    expect(open('theory_first', [T])).toEqual(['example', 'focus']);
    expect(open('theory_first', [T, T])).toEqual(['example']);
    expect(open('practice_first', [T])).toEqual([]);
    expect(open('practice_first', [F])).toEqual(['example']);
  });

  it('searches along the track for a new student without asking a topic twice', () => {
    const scope = Array.from({ length: 60 }, (_, i) => `t${i}`);
    const run = (answer: (i: number) => boolean) => {
      const asked: Array<{ concept_id: string; correct: boolean }> = [];
      for (let n = 0; n < 4; n++) {
        const id = checkTopic(scope, asked)!;
        asked.push({ concept_id: id, correct: answer(Number(id.slice(1))) });
      }
      return asked.map((a) => Number(a.concept_id.slice(1)));
    };
    expect(run(() => false)).toEqual([24, 11, 5, 2]);
    expect(run(() => true)).toEqual([24, 42, 51, 55]);
    expect(new Set(run((i) => i < 30)).size).toBe(4);
    expect(checkTopic(['x'], [{ concept_id: 'x', correct: true }])).toBeNull();
  });
});

describe('picking a question', () => {
  const q = (id: string, over: Partial<BankQuestion> = {}): BankQuestion => ({
    id,
    lesson_id: 'a',
    kind: 'numeric',
    difficulty: 'medium',
    stem_en: 'Compute $f(2)$.',
    stem_he: 'חשבו את $f(2)$.',
    options_en: null,
    options_he: null,
    correct_index: null,
    correct_answer: '4',
    answer_payload: null,
    explanation_en: 'e',
    explanation_he: 'ה',
    skill_atoms: [],
    ...over,
  });
  const want = {
    step: 'alone' as const,
    difficulty: 'medium' as const,
    pointsGroup: '4pt',
    askedNow: new Set<string>(),
    askedBefore: new Set<string>(),
  };
  const pick = (qs: BankQuestion[], over: Partial<Parameters<typeof pickQuestion>[1]> = {}) =>
    pickQuestion(qs, { ...want, ...over }, () => 0)?.id;

  it("never gives a question above the student's units", () => {
    expect(pick([q('hard', { points_level_min: '5pt' })])).toBeUndefined();
    expect(fitsLevel('3pt', '5pt')).toBe(true);
    for (const above of ['university', 'uni', 'course', 'makhina']) {
      for (const school of ['3pt', '4pt', '5pt', 'hs_physics']) {
        for (const level of levelsToTry(school)) expect(fitsLevel(above, level)).toBe(false);
      }
      expect(fitsLevel(above, null)).toBe(true);
    }
    expect(fitsLevel('hs_physics', 'hs_physics')).toBe(true);
  });

  it('knows a question again after a lesson refresh gave it a new id', () => {
    const again = q('new-id', { stem_he: 'חשבו  את $f(2)$. ' });
    const asked = new Set([stemKey(q('old-id'))]);
    expect(pick([again], { askedNow: asked })).toBeUndefined();
    const other = q('other', {
      stem_en: 'Compute $f(3)$.',
      stem_he: 'חשבו את $f(3)$.',
      difficulty: 'hard',
    });
    expect(pick([again, other], { askedBefore: asked })).toBe('other');
  });

  it('prefers the missed skill, then the level', () => {
    const bank = [q('level'), q('skill', { difficulty: 'easy', skill_atoms: ['chain'] })];
    expect(pick(bank)).toBe('level');
    expect(pick(bank, { step: 'repair', skills: ['chain'] })).toBe('skill');
  });

  it('keeps full solutions, which need the AI checker, for the last question', () => {
    const bank = [q('full', { kind: 'open' }), q('short', { difficulty: 'hard' })];
    for (const step of ['warmup', 'example', 'focus', 'alone', 'review'] as const) {
      expect(pick(bank, { step })).toBe('short');
    }
    expect(pick(bank, { step: 'exam' })).toBe('full');
    const sameSkill = [q('full', { kind: 'open', skill_atoms: ['chain'] }), q('short')];
    expect(pick(sameSkill, { step: 'repair', skills: ['chain'] })).toBe('short');
  });

  it('repeats an old question only when nothing new is left, and never twice in a session', () => {
    const bank = [q('old'), q('new', { difficulty: 'hard' })];
    expect(pick(bank, { askedBefore: new Set(['old']) })).toBe('new');
    expect(pick([q('old')], { askedBefore: new Set(['old']) })).toBe('old');
    expect(pick([q('old')], { askedNow: new Set(['old']) })).toBeUndefined();
  });

  it('tells q1 of one lesson from q1 of another', () => {
    expect(questionKey(q('q1', { lesson_id: 'b' }))).toBe('b/q1');
  });

  it.each([
    ['asks for a word', { kind: 'short_answer', correct_answer: 'decreases' }],
    ['is about exam habits', { stem_he: 'נכון או לא: הצבה היא הרגל טוב $x$' }],
    ['has no key', { kind: 'mcq', options_he: ['א', 'ב'], options_en: ['a', 'b'] }],
    ['has no Hebrew', { stem_he: '' }],
    ['needs a drawing nobody sees', { kind: 'open', stem_he: 'נתון שרטוט של $y=f(x)$. סמנו' }],
  ])('skips a question that %s', (_, over) => {
    expect(usableForPractice(q('x', over), '5pt')).toBe(false);
  });

  it('has enough questions for a full session in every topic of every goal', () => {
    // The real lessons: a topic with too few would leave a student stuck.
    const bank = JSON.parse(
      readFileSync(new URL('./lessons-bundle.generated.json', import.meta.url), 'utf8'),
    ) as Record<string, { questions: BankQuestion[] }>;
    const goals = (
      frontiers as { goals: Record<string, { points_group: string; core: { id: string }[] }> }
    ).goals;
    const short: string[] = [];
    for (const [goal, { points_group, core }] of Object.entries(goals)) {
      for (const { id } of core) {
        const lessons = new Set([resolveVariantLessonId(id, points_group), id]);
        const all = [...lessons].flatMap((l) => bank[l]?.questions ?? []);
        const n = Math.max(
          ...levelsToTry(points_group).map(
            (level) => all.filter((x) => usableForPractice(x, level)).length,
          ),
        );
        if (n < 6) short.push(`${goal}/${id}: ${n}`);
      }
    }
    // Every question there is marked 5 units or university. Those two are skipped.
    const known = ['bagrut_math_3/probability_basic: 0', 'bagrut_math_4/probability_basic: 0'];
    expect(short.filter((s) => !known.includes(s))).toEqual([]);
  });
});
