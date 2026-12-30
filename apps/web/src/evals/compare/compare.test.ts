/** The comparison against the real chat route, with a fake model behind it. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLLMConfigCache } from '@/lib/llm-provider';
import { COMPARE_CASES } from './cases';
import { PLAIN_PROMPT, runComparison, type ComparePair } from './run';
import { blindSheet, tally, type Vote } from './sheet';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'eval_learner', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));
vi.mock('@/lib/neon-db', async (original) => ({
  ...(await original<typeof import('@/lib/neon-db')>()),
  ...(await import('./student')).studentDb,
}));
vi.mock('@/lib/student-picture-load', async () => ({
  loadStudentPicture: (await import('./student')).loadStudentPicture,
}));
vi.mock('@/lib/learner-xp', async (original) => ({
  ...(await original<typeof import('@/lib/learner-xp')>()),
  ...(await import('./student')).noXp,
}));
vi.mock('@/lib/learning-plan', async (original) => ({
  ...(await original<typeof import('@/lib/learning-plan')>()),
  ...(await import('./student')).noSkillPath,
}));

const realEnv = { ...process.env };
const LIMITS = { host: 'llm.test', models: ['test-model'], maxRequests: 100 };
const [weak, strong] = [COMPARE_CASES[0]!, COMPARE_CASES[1]!];
const GOOD = 'לפי כלל השרשרת הנגזרת היא $30x(3x^2+1)^4$.';

interface Body {
  stream?: boolean;
  model: string;
  messages: Array<{ role: string; content: string }>;
}
let bodies: Body[] = [];
const isPlain = (b: Body) => b.messages[0]!.content === PLAIN_PROMPT;

const fakeModel =
  (plainReply: string | number = GOOD, oursReply = GOOD): typeof fetch =>
  async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    if (isPlain(body)) {
      if (typeof plainReply === 'number') return new Response('error', { status: plainReply });
      return Response.json({ choices: [{ message: { content: plainReply } }] });
    }
    if (!body.stream) return Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] });
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: oursReply } }] })}\n\ndata: [DONE]\n\n`,
    );
  };

beforeAll(async () => {
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  for (const k of ['LLM_PRIMARY_MODEL', 'LLM_FALLBACK_MODELS', 'LLM_CHEAP_MODEL']) {
    process.env[k] = 'test-model';
  }
  process.env.LLM_BASE_URL = 'https://llm.test/v1';
  process.env.LLM_API_KEY = 'test-key';
  resetLLMConfigCache();
  await import('@/app/api/chat/route');
}, 60_000);
beforeEach(() => {
  bodies = [];
});
afterAll(() => {
  process.env = realEnv;
});

describe('runComparison', () => {
  it('tells our chat about each student, and the plain chatbot nothing', async () => {
    const report = await runComparison({
      cases: [weak, strong],
      realFetch: fakeModel(),
      limits: LIMITS,
    });
    expect(report.summary).toEqual({ status: 'finished', stopped: null });
    const [first, second] = bodies.filter((b) => b.stream).map((b) => b.messages[0]!.content);
    expect(first).toMatch(/THIS QUESTION.*0 of the last 5 right/);
    expect(second).toMatch(/THIS QUESTION.*5 of the last 5 right/);
    expect(bodies.filter(isPlain).map((b) => b.messages)).toEqual(
      [weak, strong].map((c) => [
        { role: 'system', content: PLAIN_PROMPT },
        { role: 'user', content: c.message },
      ]),
    );
    expect(report.runs[0]).toMatchObject({
      ours: { reply: GOOD, model: 'test-model', problems: [], promptChars: first!.length },
      plain: { reply: GOOD, model: 'test-model', problems: [], promptChars: PLAIN_PROMPT.length },
    });
    // The first question loads the lessons.
  }, 60_000);

  it('checks both answers the same way', async () => {
    const report = await runComparison({
      cases: [weak],
      realFetch: fakeModel('הנגזרת היא $5(3x^2+1)$.', 'הנגזרת היא $9x$.'),
      limits: LIMITS,
    });
    expect(report.runs[0]!.ours.problems).toEqual(['missing_answer']);
    expect(report.runs[0]!.plain.problems).toEqual(['missing_answer']);
  });

  it('keeps no half pair when a limit is hit, and carries on from there later', async () => {
    const stopped = await runComparison({
      cases: [weak, strong],
      realFetch: fakeModel(429),
      limits: LIMITS,
    });
    expect(stopped.runs).toEqual([]);
    expect(stopped.summary).toMatchObject({ status: 'not_finished' });
    expect(stopped.summary.stopped).toMatch(/429/);

    const one = await runComparison({ cases: [weak], realFetch: fakeModel(), limits: LIMITS });
    bodies = [];
    const rest = await runComparison({
      cases: [weak, strong],
      previous: one.runs,
      realFetch: fakeModel(),
      limits: LIMITS,
    });
    expect(rest.summary.status).toBe('finished');
    expect(bodies.filter(isPlain)).toHaveLength(1);
  });

  it('leaves out a pair when our limit cut the plain answer short', async () => {
    const report = await runComparison({
      cases: [weak],
      realFetch: async (input, init) =>
        isPlain(JSON.parse(String(init?.body)) as Body)
          ? Response.json({ choices: [{ message: { content: GOOD }, finish_reason: 'length' }] })
          : fakeModel()(input, init),
      limits: LIMITS,
    });
    expect(report.runs[0]!.plain.problems).toEqual(['cut_off']);
    expect(blindSheet([weak], report.runs, 'a').leftOut).toEqual([weak.id]);
  });

  it('gives every invented student to our chat without an error', async () => {
    const report = await runComparison({
      cases: COMPARE_CASES,
      realFetch: fakeModel(),
      limits: LIMITS,
    });
    expect(report.summary).toEqual({ status: 'finished', stopped: null });
    // Every question reaches the model; none gets a fixed text.
    expect(report.runs.filter((r) => r.ours.fixedText).map((r) => r.id)).toEqual([]);
    const { rows, leftOut } = blindSheet(COMPARE_CASES, report.runs, 'a');
    expect(leftOut).toEqual([]);
    expect(rows).toHaveLength(COMPARE_CASES.length);
  }, 60_000);

  it('never tells our chat that a strong topic is at zero', async () => {
    await runComparison({ cases: COMPARE_CASES, realFetch: fakeModel(), limits: LIMITS });
    const prompts = bodies.filter((b) => b.stream).map((b) => b.messages[0]!.content);
    const strongInQuadratics = prompts.filter((p) =>
      /Strong:.*משוואות ריבועיות \(5 of the last 5 right/.test(p),
    );
    expect(strongInQuadratics.length).toBeGreaterThan(0);
    for (const p of strongInQuadratics) expect(p).not.toMatch(/\[equations_quadratic\][^\n]*~0%/);
  }, 60_000);

  it('never tells our chat that a student who practised did nothing', async () => {
    await runComparison({ cases: COMPARE_CASES, realFetch: fakeModel(), limits: LIMITS });
    const prompts = bodies.filter((b) => b.stream).map((b) => b.messages[0]!.content);
    expect(prompts).toHaveLength(COMPARE_CASES.length);
    for (const p of prompts) {
      expect(p).not.toMatch(/XP: 0|\b0 XP|Reviews due: 0|No items due for review|No FSRS-due items/);
    }
  }, 60_000);

  it('tells the fixed status text what the student did and learns this week', async () => {
    const mentor = {
      ...COMPARE_CASES.find((c) => c.id === 'mentor-today')!,
      message: 'מה הסטטוס הנוכחי שלי',
    };
    const report = await runComparison({
      cases: [mentor],
      realFetch: fakeModel(),
      limits: LIMITS,
    });
    const { reply, fixedText } = report.runs[0]!.ours;
    expect(fixedText).toBe(true);
    // Learners see a fixed text too, so people still judge it.
    expect(blindSheet([mentor], report.runs, 'a').leftOut).toEqual([]);
    expect(reply).toContain('משוואות טריגונומטריות');
    expect(reply).not.toContain('trigonometry_equations');
  }, 60_000);

  it.each(['ours', 'plain'])('asks again later when the model gave %s no answer', async (side) => {
    const report = await runComparison({
      cases: [weak, strong],
      realFetch: async (input, init) =>
        isPlain(JSON.parse(String(init?.body)) as Body) === (side === 'plain')
          ? new Response('error', { status: 503 })
          : fakeModel()(input, init),
      limits: LIMITS,
    });
    expect(report.runs).toEqual([]);
    expect(report.unanswered).toEqual([weak.id, strong.id]);
    expect(report.summary).toEqual({ status: 'not_finished', stopped: null });
  }, 60_000);

  it('treats a dropped connection as no answer', async () => {
    const report = await runComparison({
      cases: [weak],
      realFetch: async (input, init) => {
        if (isPlain(JSON.parse(String(init?.body)) as Body)) throw new TypeError('fetch failed');
        return fakeModel()(input, init);
      },
      limits: LIMITS,
    });
    expect(report.unanswered).toEqual([weak.id]);
  });

  it('gives the console back when a reply never comes', async () => {
    const write = process.stdout.write;
    const report = await runComparison({
      cases: [weak],
      realFetch: () => new Promise(() => {}),
      limits: LIMITS,
      turnTimeoutMs: 300,
    });
    expect(report.summary.stopped).toBe('a reply took too long');
    expect(process.stdout.write).toBe(write);
  });
});

describe('blind sheet', () => {
  const cases = Array.from({ length: 14 }, (_, i) => ({ ...weak, id: `c${i}` }));
  const runs: ComparePair[] = cases.map((c) => ({
    id: c.id,
    ours: { reply: `O ${c.id}`, model: 'm', problems: [], promptChars: 1 },
    plain: { reply: `P ${c.id}`, model: 'm', problems: [], promptChars: 1 },
  }));

  it('shows ours first in half the pairs, in an order the seed decides', () => {
    const { rows, key } = blindSheet(cases, runs, 'a');
    expect(rows.map((r) => r.id)).toEqual(cases.map((c) => c.id));
    expect(Object.values(key).filter((s) => s === 'ours')).toHaveLength(7);
    for (const r of rows) expect(r.A.startsWith('O')).toBe(key[r.id] === 'ours');
    expect(blindSheet(cases, runs, 'a').key).toEqual(key);
    expect(blindSheet(cases, runs, 'b').key).not.toEqual(key);
  });

  it('does not say anywhere in a row which answer is ours', () => {
    const { rows } = blindSheet(cases, runs, 'a');
    expect(Object.keys(rows[0]!).sort()).toEqual(['A', 'B', 'id', 'judgeNote', 'question']);
  });

  it('leaves out pairs that were cut short or come from two models', () => {
    const odd = structuredClone(runs);
    odd[0]!.plain.problems = ['cut_off'];
    odd[1]!.ours.model = 'smaller';
    const { rows, leftOut } = blindSheet(cases, odd, 'a');
    expect(leftOut.sort()).toEqual(['c0', 'c1']);
    expect(rows).toHaveLength(12);
  });

  it('counts votes by who wrote the chosen answer', () => {
    const { key } = blindSheet(cases, runs, 'a');
    const votes: Record<string, Vote> = {};
    cases.forEach((c, i) => {
      const oursIs: Vote = key[c.id] === 'ours' ? 'A' : 'B';
      votes[c.id] = i < 10 ? oursIs : i < 12 ? 'same' : oursIs === 'A' ? 'B' : 'A';
    });
    const t = tally(key, votes);
    expect(t).toMatchObject({ ours: 10, plain: 2, same: 2, missing: [] });
    // 2 * (1 + 12 + 66) / 4096
    expect(t.chance).toBeCloseTo(0.0386, 4);
  });

  it('refuses a mistyped vote and names the pairs without one', () => {
    expect(() => tally({ a: 'ours' }, { a: 'a' as Vote })).toThrow(/a/);
    expect(tally({ a: 'ours', b: 'plain' }, { a: 'A' }).missing).toEqual(['b']);
  });

  it('calls an even result chance', () => {
    expect(tally({ a: 'ours', b: 'ours' }, { a: 'A', b: 'B' }).chance).toBe(1);
    expect(tally({ a: 'ours' }, { a: 'same' }).chance).toBe(1);
  });
});
