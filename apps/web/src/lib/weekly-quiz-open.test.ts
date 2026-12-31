/**
 * Opens a weekly test through the real code. Only the database driver and the
 * AI provider are replaced; lesson questions come from the real lessons.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import bundle from './lessons-bundle.generated.json';

type Row = Record<string, unknown>;
const lessons = bundle as unknown as Record<string, { questions: Row[] }>;
const db = vi.hoisted(() => ({
  concepts: [] as string[],
  earlier: [] as string[][],
  profile: {} as Record<string, unknown>,
  saved: null as null | { id: string; questions: Array<Record<string, unknown>> },
  attempts: 0,
  attemptsSaved: 0,
  lessonsDown: false,
  answers: [] as Array<Record<string, unknown>>,
  asked: [] as string[],
  askedInEarlierWeeks: false,
}));
const model = vi.hoisted(() => ({ reply: vi.fn() }));

vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const q = parts.join('?').replace(/\s+/g, ' ').trim();
    if (q.includes('FROM learner_profiles')) return [db.profile];
    if (q.startsWith('SELECT pw.concepts')) {
      const week = values[2] as number;
      return [db.concepts, ...db.earlier].map((concepts, i) => ({ concepts, week_number: week - i }));
    }
    if (q.startsWith('SELECT id::text, questions, submitted_at')) return db.saved ? [db.saved] : [];
    if (q.startsWith('INSERT INTO test_attempts')) db.attemptsSaved += 1;
    if (q.startsWith('SELECT COUNT(*)::int AS n FROM test_attempts')) return [{ n: db.attempts }];
    if (q.startsWith('SELECT id::text, questions FROM weekly_quizzes_ai')) {
      return db.saved ? [db.saved] : [];
    }
    if (q.startsWith('SELECT attempt_log')) return db.answers.length ? [{ attempt_log: db.answers, at: '2026-12-30T10:00:00Z' }] : [];
    if (q.startsWith("SELECT q->>'source_question_id'")) {
      db.askedInEarlierWeeks = values.includes(true);
      return db.asked.map((id) => ({ id, last: 0 }));
    }
    if (q.startsWith('INSERT INTO weekly_quizzes_ai')) {
      // The statement's rule: a row is replaced only while it is still the one read.
      const [fresh, seen] = values.slice(-2) as [string, string | null];
      expect(q).toContain('WHEN weekly_quizzes_ai.questions = ?::jsonb THEN EXCLUDED.questions');
      if (!db.saved || JSON.stringify(db.saved.questions) === seen) {
        db.saved = { id: 'quiz-1', questions: JSON.parse(fresh) };
      }
      return [db.saved];
    }
    if (q.includes('FROM lesson_questions q JOIN lessons l')) {
      if (db.lessonsDown) throw new Error('planted database failure');
      return (values[0] as string[]).flatMap((id) =>
        (lessons[id]?.questions ?? [])
          .filter((x) => x.kind === 'open' || x.kind === 'derivation')
          .map((x) => ({ ...x, concept_id: id })),
      );
    }
    return [];
  },
}));
vi.mock('@/lib/llm-provider', () => ({
  llmCompleteJson: model.reply,
  resolveModelChain: () => ['m'],
}));

process.env.DATABASE_URL = 'postgresql://u:p@x.test/db';
const { generateWeeklyQuizForUser, submitWeeklyQuizForUser } = await import('./weekly-quiz');
const open = (locale: 'he' | 'en' = 'he') => generateWeeklyQuizForUser('u1', 'plan-1', 1, locale);

beforeEach(() => {
  db.concepts = ['logarithms', 'sequences_geometric', 'derivatives_rules'];
  db.earlier = [];
  // As onboarding stores it: the goal is display text, the key sits elsewhere.
  db.profile = {
    learner_id: 'u1', goal: 'Pass Bagrut — Math 5pt', points_group: '5pt', subjects: ['math'],
    personality_profile: { goal_key: 'bagrut_math_5' },
  };
  db.saved = null;
  db.attempts = 0;
  db.attemptsSaved = 0;
  db.lessonsDown = false;
  db.answers = [];
  db.asked = [];
  db.askedInEarlierWeeks = false;
  model.reply.mockReset().mockResolvedValue(null);
});

const aiQuestion = (id: string) => ({
  id, topic: 'logarithms', subject: 'math', difficulty: 0.9, kind: 'open',
  stem: `An AI question ${id}`, options: [], source: 'llm_fallback',
});

describe('opening the weekly test', () => {
  it('gives full questions on the week’s topics without asking AI', async () => {
    const quiz = await open();
    expect(model.reply).not.toHaveBeenCalled();
    expect(quiz?.questions).toHaveLength(3);
    expect(new Set(quiz?.questions.map((q) => q.topic))).toEqual(new Set(db.concepts));
    for (const q of db.saved!.questions) expect(q.model_answer).toBeTruthy();
  });

  it('gives two clicks at the same moment the same questions', async () => {
    const [a, b] = await Promise.all([open(), open()]);
    expect(a?.questions.map((q) => q.id)).toEqual(b?.questions.map((q) => q.id));
  });

  it('shows each part of a multi-part question once', async () => {
    const quiz = await open();
    const multi = quiz!.questions.filter((q) => (q.parts?.length ?? 0) >= 2);
    expect(multi.length).toBeGreaterThan(0);
    for (const q of multi) for (const p of q.parts!) expect(q.stem).not.toContain(p.body);
  });

  it('starts with the topic the learner keeps getting wrong in practice', async () => {
    db.concepts = ['logarithms', 'sequences_geometric', 'circles', 'analytic_geometry'];
    for (const weak of db.concepts) {
      db.saved = null;
      db.answers = [1, 2, 3].map((n) => ({
        concept_id: weak, correct: false, gave_up: false, question_id: `p${n}`, at: `2026-12-30T0${n}:00:00Z`,
      }));
      expect((await open())?.questions[0]?.topic).toBe(weak);
    }
  });

  it('does not put a topic last after one right answer, but does after three', async () => {
    db.concepts = ['logarithms', 'sequences_geometric', 'circles', 'analytic_geometry'];
    const topicsAfter = async (rightAnswers: number) => {
      db.saved = null;
      db.answers = Array.from({ length: rightAnswers }, (_, n) => ({
        concept_id: 'logarithms', correct: true, gave_up: false, question_id: `p${n}`, at: `2026-12-30T0${n}:00:00Z`,
      }));
      return (await open())!.questions.map((q) => q.topic);
    };
    expect((await topicsAfter(1))[0]).toBe('logarithms');
    expect(await topicsAfter(3)).not.toContain('logarithms');
  });

  it('asks 4-unit learners about the derivative topics in their week', async () => {
    Object.assign(db.profile, {
      goal: 'Pass Bagrut — Math 4pt', points_group: '4pt', personality_profile: { goal_key: 'bagrut_math_4' },
    });
    db.concepts = ['circles', 'derivatives_rules', 'derivatives_applications'];
    const quiz = await open();
    expect(new Set(quiz?.questions.map((q) => q.topic))).toEqual(new Set(db.concepts));
    expect(quiz?.questions.every((q) => (q.parts?.length ?? 0) >= 2)).toBe(true);
  });

  it('leaves integrals out of the first weeks of an older 4-unit plan, not of later weeks', async () => {
    Object.assign(db.profile, {
      goal: 'Pass Bagrut — Math 4pt', points_group: '4pt', personality_profile: { goal_key: 'bagrut_math_4' },
    });
    db.concepts = ['arithmetic', 'integrals_applications'];
    const topicsIn = async (week: number) => {
      db.saved = null;
      const quiz = await generateWeeklyQuizForUser('u1', 'plan-1', week, 'he');
      return quiz!.questions.map((q) => q.topic);
    };
    expect(new Set(await topicsIn(1))).toEqual(new Set(['arithmetic']));
    // The old plan's topic now stands for the two that the 4-unit exam has.
    const later = await topicsIn(3);
    expect(later).toContain('areas_between_curves');
    expect(later).not.toContain('integrals_applications');
  });

  it('asks a 4-unit learner about areas in the week that a new plan has them', async () => {
    Object.assign(db.profile, {
      goal: 'Pass Bagrut — Math 4pt', points_group: '4pt', personality_profile: { goal_key: 'bagrut_math_4' },
    });
    db.concepts = ['areas_between_curves'];
    const quiz = await generateWeeklyQuizForUser('u1', 'plan-1', 9, 'he');
    expect(quiz!.questions.map((q) => q.topic)).toContain('areas_between_curves');
  });

  const learner = (units: 3 | 4 | 5) =>
    Object.assign(db.profile, {
      goal: `Pass Bagrut — Math ${units}pt`, points_group: `${units}pt`,
      personality_profile: { goal_key: `bagrut_math_${units}` },
    });

  it('asks 4-unit learners about logarithms, which only the level’s page lists', async () => {
    learner(4);
    db.concepts = ['circles', 'logarithms'];
    expect((await open())!.questions.map((q) => q.topic)).toContain('logarithms');
  });

  it.each([
    [3, 'fractions_algebraic'],
    [4, 'combinatorics'],
    [5, 'normal_distribution_basics'],
  ] as const)('never asks %s-unit learners about %s, which is outside their exams', async (units, outside) => {
    learner(units);
    const topics = async (concepts: string[], earlier: string[][] = []) => {
      Object.assign(db, { saved: null, concepts, earlier });
      const quiz = await generateWeeklyQuizForUser('u1', 'plan-1', 5, 'he');
      return quiz!.questions.map((q) => q.topic);
    };
    expect(new Set(await topics([outside, 'equations_quadratic']))).toEqual(new Set(['equations_quadratic']));
    // Nothing else in the week: the weeks before it, or else the start of the course.
    expect(new Set(await topics([outside], [[outside], ['equations_quadratic']]))).toEqual(new Set(['equations_quadratic']));
    const start = await topics([outside]);
    expect(start.length).toBeGreaterThan(1);
    expect(start).not.toContain(outside);
    expect(model.reply).not.toHaveBeenCalled();
  });

  it('does not reach back to the integrals an older 4-unit plan put in week 1', async () => {
    learner(4);
    Object.assign(db, { concepts: ['combinatorics'], earlier: [['arithmetic', 'integrals_applications']] });
    const quiz = await generateWeeklyQuizForUser('u1', 'plan-1', 2, 'he');
    expect(new Set(quiz!.questions.map((q) => q.topic))).toEqual(new Set(['arithmetic']));
  });

  it('counts the practice entries of a week, and does not go back when one fits', async () => {
    Object.assign(db, {
      concepts: ['integrals_techniques', 'train:logarithms:12', 'rest'],
      earlier: [['derivatives_rules']],
    });
    expect(new Set((await open())!.questions.map((q) => q.topic))).toEqual(new Set(['logarithms']));
    Object.assign(db, { saved: null, concepts: ['train:logarithms:12'] });
    expect(new Set((await open())!.questions.map((q) => q.topic))).toEqual(new Set(['logarithms']));
  });

  it('does not repeat an earlier week’s questions when it goes back to that week', async () => {
    const goBack = async () => {
      Object.assign(db, {
        saved: null, concepts: ['integrals_techniques'], earlier: [['logarithms', 'derivatives_rules']],
      });
      await generateWeeklyQuizForUser('u1', 'plan-1', 2, 'he');
      return db.saved!.questions.map((q) => q.source_question_id as string);
    };
    const first = (await goBack())[0]!;
    expect(db.askedInEarlierWeeks).toBe(true);
    db.asked = [first];
    expect(await goBack()).not.toContain(first);
  });

  it('gives a shorter test to someone who concentrates for 20 minutes', async () => {
    db.profile.personality_profile = { goal_key: 'bagrut_math_5', attention_span_min: 20 };
    const quiz = await open();
    expect(quiz?.questions).toHaveLength(2);
    expect(quiz?.time_limit_s).toBe(44 * 60);
  });

  it('opens even when the practice history cannot be understood', async () => {
    db.answers = [null as unknown as Record<string, unknown>];
    expect((await open())?.questions).toHaveLength(3);
  });

  it('does not repeat the earlier test on a retake', async () => {
    db.concepts = ['circles', 'logarithms'];
    await open();
    const ids = () => db.saved!.questions.map((q) => q.source_question_id as string);
    const first = ids();
    Object.assign(db, { saved: null, attempts: 1, asked: first });
    await open();
    expect(ids().filter((id) => first.includes(id))).toEqual([]);
  });

  it('never sends the solutions to the learner', async () => {
    const quiz = await open();
    for (const q of quiz!.questions) {
      expect(q).not.toHaveProperty('model_answer');
      expect(q).not.toHaveProperty('rubric');
    }
  });

  it('replaces a saved AI test that ended up with one question', async () => {
    db.saved = { id: 'old', questions: [aiQuestion('a')] };
    expect((await open())?.questions).toHaveLength(3);
  });

  it('keeps a saved test that is complete', async () => {
    db.saved = { id: 'old', questions: ['a', 'b', 'c', 'd'].map(aiQuestion) };
    expect((await open())?.questions.map((q) => q.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('gives both clicks the first saved test when they wrote different ones', async () => {
    db.concepts = ['logarithms']; // one authored exam question, so AI is asked for one more
    db.lessonsDown = true;
    // The other click saves its test while this one is still waiting for AI.
    model.reply.mockImplementation(async () => {
      db.saved = { id: 'other', questions: [aiQuestion('a'), aiQuestion('b')] };
      return null;
    });
    const quiz = await open();
    expect(quiz?.quiz_id).toBe('other');
    expect(quiz?.questions.map((q) => q.id)).toEqual(['a', 'b']);
  });

  it('does not grade answers to questions the test no longer has', async () => {
    db.saved = { id: 'old', questions: ['a', 'b', 'c', 'd'].map(aiQuestion) };
    const answers = [{ item_id: 'gone', chosen: 'my work' }];
    expect(await submitWeeklyQuizForUser('u1', 'old', { planId: 'p', weekNum: 1, answers })).toBeNull();
    expect(db.attemptsSaved).toBe(0);
  });

  it('asks AI only when the lessons give fewer than two questions', async () => {
    db.concepts = ['combinatorics'];
    db.lessonsDown = true;
    expect(await open()).toBeNull();
    expect(model.reply).toHaveBeenCalled();
    // Two questions at a time: four in one request is over Groq's free limit.
    expect(model.reply.mock.calls[0]![0].messages[0].content).toContain('question_count: 2');
  });
});
