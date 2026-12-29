/** The eval runner against the real chat route, with a fake model behind it. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getAgentPersona } from '@/lib/agent-prompts';
import { resetLLMConfigCache } from '@/lib/llm-provider';
import { TUTOR_CASES } from './cases';
import { runTutorEval } from './run';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'eval_learner', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));
vi.mock('@/lib/neon-db', async (original) => ({
  ...(await original<typeof import('@/lib/neon-db')>()),
  ...(await import('./learner')).learnerDb,
}));

const realEnv = { ...process.env };
const LIMITS = { host: 'llm.test', models: ['test-model'], maxRequests: 100 };
const pick = (...ids: string[]) => TUTOR_CASES.filter((c) => ids.includes(c.id));
let systems: string[] = [];
let lastMessages: Array<{ content: string }> = [];

/** Answers streamed (learner-facing) calls from `answers`; planner calls add nothing. */
function fakeModel(answers: (n: number) => string | number): typeof fetch {
  let n = 0;
  return async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as {
      stream?: boolean;
      messages: Array<{ content: string }>;
    };
    if (!body.stream) return Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] });
    systems.push(body.messages[0]!.content);
    lastMessages = body.messages;
    const answer = answers(n++);
    if (typeof answer === 'number') return new Response('error', { status: answer });
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: [DONE]\n\n`,
    );
  };
}

describe('runTutorEval', () => {
  beforeAll(async () => {
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    process.env.LLM_BASE_URL = 'https://llm.test/v1';
    process.env.LLM_API_KEY = 'test-key';
    process.env.LLM_PRIMARY_MODEL = 'test-model';
    process.env.LLM_FALLBACK_MODELS = 'test-model';
    process.env.LLM_CHEAP_MODEL = 'test-model';
    resetLLMConfigCache();
    await import('@/app/api/chat/route');
  }, 60_000);
  afterAll(() => {
    process.env = realEnv;
  });

  it('passes a question the model gets right 3 times', async () => {
    const [c] = pick('integral-simpler');
    const report = await runTutorEval({ cases: [c!], realFetch: fakeModel(() => c!.good), limits: LIMITS });
    expect(report.summary).toMatchObject({ status: 'passed', passed: ['integral-simpler'] });
    expect(report.runs).toHaveLength(3);
    expect(report.runs[0]).toMatchObject({ outcome: 'passed_first_time', model: 'test-model' });
  });

  it('fails a question the model gets wrong once in 3', async () => {
    const [c] = pick('integral-simpler');
    const report = await runTutorEval({
      cases: [c!],
      realFetch: fakeModel((n) => (n === 1 ? c!.bad : c!.good)),
      limits: LIMITS,
    });
    expect(report.summary).toMatchObject({ status: 'failed', failed: ['integral-simpler'] });
  });

  it('is not finished, and asks nothing more, after a rate limit', async () => {
    const [a, b] = pick('integral-simpler', 'chain-rule');
    const report = await runTutorEval({
      cases: [a!, b!],
      realFetch: fakeModel((n) => (n < 3 ? a!.good : 429)),
      limits: LIMITS,
    });
    expect(report.summary).toMatchObject({
      status: 'not_finished',
      passed: ['integral-simpler'],
      failed: [],
      unfinished: ['chain-rule'],
    });
    expect(report.runs).toHaveLength(3);
  }, 60_000);

  it('continues an earlier unfinished run without asking the same again', async () => {
    const c = pick('integral-simpler')[0]!;
    const first = await runTutorEval({ cases: [c], repeats: 2, realFetch: fakeModel(() => c.good), limits: LIMITS });
    const saved: number[] = [];
    systems = [];
    const report = await runTutorEval({
      cases: [c],
      previous: first.runs,
      realFetch: fakeModel(() => c.good),
      limits: LIMITS,
      onRun: (r) => saved.push(r.runs.length),
    });
    expect(systems).toHaveLength(1);
    expect(saved).toEqual([3]);
    expect(report.summary.status).toBe('passed');
    expect(report.runs.map((r) => r.run)).toEqual([1, 2, 3]);
  });

  it('is not finished when a reply never ends', async () => {
    const c = pick('integral-simpler')[0]!;
    const hang: typeof fetch = () => new Promise(() => undefined);
    const report = await runTutorEval({ cases: [c], realFetch: hang, limits: LIMITS, turnTimeoutMs: 200 });
    expect(report.summary.status).toBe('not_finished');
    expect(report.summary.stopped).toMatch(/took too long/);
  });

  it('sends nothing more after giving up on a slow reply', async () => {
    const c = pick('integral-simpler')[0]!;
    let sent = 0;
    const slow: typeof fetch = async () => {
      sent += 1;
      await new Promise((r) => setTimeout(r, 300));
      return new Response('error', { status: 500 });
    };
    const before = globalThis.fetch;
    globalThis.fetch = slow;
    try {
      await runTutorEval({ cases: [c], realFetch: slow, limits: LIMITS, turnTimeoutMs: 100 });
      const atReturn = sent;
      await new Promise((r) => setTimeout(r, 2500));
      expect(sent).toBe(atReturn);
    } finally {
      globalThis.fetch = before;
    }
  });

  it('counts "no model answer" as a failure, not a pass', async () => {
    const [c] = pick('water-formula');
    const down: typeof fetch = async () => new Response('error', { status: 500 });
    const report = await runTutorEval({ cases: [c!], realFetch: down, limits: LIMITS });
    expect(report.summary.status).toBe('failed');
    expect(report.runs[0]!.problems).toContain('no_model_answer');
  }, 60_000);

  it('sends the live persona, the saved dialogue mode and the lesson', async () => {
    systems = [];
    const [lesson, socratic] = pick('integral-simpler', 'quadratic-direct-ask');
    await runTutorEval({ cases: [lesson!], repeats: 1, realFetch: fakeModel(() => lesson!.good), limits: LIMITS });
    await runTutorEval({ cases: [socratic!], repeats: 1, realFetch: fakeModel(() => socratic!.good), limits: LIMITS });
    const role = getAgentPersona('tutor').split('\n\n### Context')[0]!;
    expect(systems[0]).toContain(role);
    expect(systems[0]).toContain('integration_intro');
    expect(systems[0]).toContain('Dialogue mode: **direct**');
    expect(systems[1]).toContain('Dialogue mode: **socratic**');
  });

  it('sends the earlier turns before the question', async () => {
    const c = pick('continue-cut-off')[0]!;
    await runTutorEval({ cases: [c], repeats: 1, realFetch: fakeModel(() => c.good), limits: LIMITS });
    expect(lastMessages.slice(1).map((m) => m.content)).toEqual([
      ...c.history!.map((t) => t.content),
      c.message,
    ]);
  });

  it('the prompt does not already state the answer to a question', async () => {
    const lesson = pick('integral-simpler')[0]!;
    systems = [];
    await runTutorEval({ cases: [lesson], repeats: 1, realFetch: fakeModel(() => lesson.good), limits: LIMITS });
    expect(systems[0]).not.toMatch(/8\s*\/\s*3|frac\{8\}\{3\}/);
  });
});
