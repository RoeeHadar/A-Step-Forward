import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** Drives the real quiz builder and provider code. Only the network and the profile are fake. */
vi.mock('@/lib/neon-db', () => ({
  getConceptMastery: async () => ({}),
  getLearnerProfile: async () => ({ goal: 'bagrut_math_4', subjects: ['math'] }),
  fetchLessonAgentHintsByConceptIds: async () => [],
  getCurrentPlan: async () => null,
}));

type Sent = {
  model: string;
  reasoning_effort?: string;
  messages: Array<{ role: string; content: string }>;
};
const sent: Sent[] = [];
let replies: Array<unknown> = [];
const TOPIC = 'inequalities';

/** A question whose solutions carry a marker, so a leak into another request shows. */
function question(name: string) {
  const part = (label: string) => ({
    label, body_en: `${name} task ${label}`, body_he: `${name} משימה ${label}`, points: 8,
  });
  return {
    kind: 'open', difficulty: 'hard', concept_id: TOPIC, skill_atoms: [],
    stem_en: `${name} stem`, stem_he: `${name} שאלה`,
    parts: [part('א'), part('ב'), part('ג')], total_points: 24,
    sample_solution_en: `${name}-KEY-EN`, sample_solution_he: `${name}-KEY-HE`,
    rubric_en: 'r', rubric_he: 'r',
  };
}
const quiz = (...names: string[]) => ({ questions: names.map(question) });
const solved = (n: number) => ({
  questions: Array.from({ length: n }, (_, i) => ({ q: i + 1, parts: [{ label: 'א', answer: '1' }] })),
});
const verdict = (...match: unknown[]) => ({ questions: match.map((m, i) => ({ q: i + 1, match: m })) });

let build: (minutes: number) => Promise<{ time_limit_s: number; questions: Array<{ ord: number; stem_en: string }> } | null>;

beforeAll(async () => {
  const { buildCustomQuiz } = await import('./quiz-builder');
  build = (minutes) => buildCustomQuiz('l1', { time_limit_min: minutes, topics: [TOPIC] });
}, 60_000);

beforeEach(async () => {
  sent.length = 0;
  vi.stubEnv('GROQ_API_KEY', 'k');
  for (const k of ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_PRIMARY_MODEL', 'LLM_CHEAP_MODEL', 'LLM_FALLBACK_MODELS', 'NVIDIA_API_KEY']) {
    vi.stubEnv(k, '');
  }
  (await import('./llm-provider')).resetLLMConfigCache();
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Sent);
    const reply = replies.shift();
    if (reply === undefined) return new Response('{}', { status: 500 });
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('checking AI-written solutions before a quiz is shown', () => {
  it('drops the question whose solution a separate solve contradicts, and keeps the other', async () => {
    replies = [quiz('wrong', 'right'), solved(2), verdict(false, true)];
    const built = await build(44);
    expect(built?.questions.map((q) => [q.ord, q.stem_en])).toEqual([[1, 'right stem']]);
    // One question fills half of the 44 minutes.
    expect(built?.time_limit_s).toBe(22 * 60);
  });

  it('writes only the missing question when one of two was rejected', async () => {
    replies = [quiz('wrong', 'right'), solved(2), verdict(false, true), quiz('new'), solved(1), verdict(true)];
    const built = await build(44);
    expect(built?.questions.map((q) => q.stem_en)).toEqual(['right stem', 'new stem']);
    expect(built?.time_limit_s).toBe(44 * 60);
    expect(sent).toHaveLength(6);
    const second = JSON.stringify(sent[3]!.messages);
    expect(second).toContain('question_count: 1');
    expect(second).toContain('write different ones: right stem');
    expect(JSON.stringify(sent[0]!.messages)).not.toContain('write different ones');
  });

  it('checks no more questions than were asked for', async () => {
    replies = [quiz('a', 'b', 'c'), solved(1), verdict(true)];
    expect((await build(22))?.questions.map((q) => q.stem_en)).toEqual(['a stem']);
    expect(JSON.stringify(sent[1]!.messages)).not.toContain('b stem');
    expect(sent).toHaveLength(3);
  });

  it('does not write more for one missing question of four', async () => {
    replies = [quiz('a', 'b', 'c', 'd'), solved(2), verdict(true, false), solved(2), verdict(true, true)];
    expect((await build(88))?.questions).toHaveLength(3);
    expect(sent).toHaveLength(5);
  });

  it('never shows the solution to the request that solves the question', async () => {
    replies = [quiz('a'), solved(1), verdict(true)];
    await build(22);
    const [, solve, compare] = sent.map((s) => JSON.stringify(s.messages));
    expect(solve).toContain('a task ג');
    // Learners read one of the two, so the solve has to see both.
    expect(solve).toContain('a stem');
    expect(solve).toContain('a שאלה');
    expect(solve).toContain('a משימה ג');
    expect(solve).not.toContain('KEY');
    expect(compare).toContain('a-KEY-HE');
    expect(compare).toContain('a-KEY-EN');
  });

  it('solves on the smaller model, with more than low effort', async () => {
    replies = [quiz('a'), solved(1), verdict(true)];
    await build(22);
    expect(sent.map((s) => [s.model, s.reasoning_effort])).toEqual([
      ['openai/gpt-oss-120b', 'low'],
      ['openai/gpt-oss-20b', 'medium'],
      ['openai/gpt-oss-20b', 'low'],
    ]);
  });

  it('writes a new quiz once when every question was rejected', async () => {
    replies = [quiz('bad'), solved(1), verdict(false), quiz('good'), solved(1), verdict(true)];
    expect((await build(22))?.questions.map((q) => q.stem_en)).toEqual(['good stem']);
  });

  it('writes more when fewer than half of the questions were confirmed, and keeps the good one', async () => {
    replies = [
      quiz('a', 'b', 'c', 'd'), solved(2), verdict(true, false), solved(2), verdict(false, false),
      quiz('a', 'e', 'f', 'g'), solved(2), verdict(true, false), solved(1), verdict(true),
    ];
    expect((await build(90))?.questions.map((q) => [q.ord, q.stem_en])).toEqual([
      [1, 'a stem'], [2, 'e stem'], [3, 'g stem'],
    ]);
  });

  it('keeps what was confirmed when the check of the other questions fails', async () => {
    replies = [quiz('a', 'b', 'c', 'd'), solved(2), verdict(true, true)];
    expect((await build(90))?.questions.map((q) => q.stem_en)).toEqual(['a stem', 'b stem']);
  });

  it('drops a question that has a solution in only one language', async () => {
    const half = { ...question('half'), sample_solution_en: '' };
    replies = [{ questions: [half, question('whole')] }, solved(2), verdict(true, true)];
    expect((await build(44))?.questions.map((q) => q.stem_en)).toEqual(['whole stem']);
  });

  it('gives up after two rejected quizzes', async () => {
    const round = [quiz('bad'), solved(1), verdict(false)];
    replies = [...round, ...round, ...round];
    expect(await build(22)).toBeNull();
    expect(sent).toHaveLength(6);
  });

  it.each([
    ['the solve fails', [quiz('a')]],
    ['the comparison fails', [quiz('a'), solved(1)]],
  ])('shows no quiz when %s, and does not write another', async (_name, given) => {
    replies = [...given];
    expect(await build(22)).toBeNull();
    // The rest are the failed request on each of the two models.
    expect(sent).toHaveLength(given.length + 2);
  });

  it.each([['true'], [undefined], [1]])('does not take %j as a confirmed match', async (match) => {
    const round = [quiz('a'), solved(1), verdict(match)];
    replies = [...round, ...round];
    expect(await build(22)).toBeNull();
  });

  it('checks four questions two at a time and matches verdicts to the right ones', async () => {
    replies = [quiz('a', 'b', 'c', 'd'), solved(2), verdict(true, false), solved(2), verdict(false, true)];
    expect((await build(90))?.questions.map((q) => q.stem_en)).toEqual(['a stem', 'd stem']);
  });
});
