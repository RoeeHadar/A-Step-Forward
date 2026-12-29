/**
 * What the learner got: passed first time, repaired, or shown although it failed.
 * Runs the real chat route; only the request APIs and the model's HTTP replies are fake.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseLogLines, runChatTurn } from '@/test-utils/chat-turn';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));

const GOOD = 'הנגזרת של $x^2$ היא $2x$, לפי כלל החזקה.';
const FILLER = 'אני חושב שזה יעזור: הנגזרת של $x^2$ היא $2x$.';
const FILLER_AGAIN = 'אני חושב שזה יעזור, התשובה היא $2x$ לפי הכלל.';
const QUESTION = 'מה הנגזרת של x בריבוע?';

const realEnv = { ...process.env };
let replies: string[] = [];
let answerCalls = 0;
const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

function fakeModel(_url: unknown, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body)) as { stream?: boolean };
  // Tool-planning and concept-classifier calls: nothing to add.
  if (!body.stream) {
    return Promise.resolve(Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] }));
  }
  const reply = replies[answerCalls++];
  if (reply === undefined) return Promise.resolve(new Response('no reply', { status: 500 }));
  const sse =
    `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n` +
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n` +
    'data: [DONE]\n\n';
  return Promise.resolve(new Response(sse, { status: 200 }));
}

async function turn(fakeReplies: string[]) {
  replies = fakeReplies;
  answerCalls = 0;
  stdout.mockClear();
  const { POST } = await import('./route');
  const shown = await runChatTurn(POST, { message: QUESTION });
  const lines = parseLogLines(stdout.mock.calls);
  return { shown, outcomes: lines.filter((l) => l.message === 'chat: reply outcome') };
}

describe('chat reply outcome log', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    process.env.LLM_BASE_URL = 'https://llm.test/v1';
    process.env.LLM_API_KEY = 'test-key';
    process.env.LLM_PRIMARY_MODEL = 'test-model';
    process.env.LLM_FALLBACK_MODELS = 'test-model';
    process.env.LLM_CHEAP_MODEL = 'test-model';
    vi.stubGlobal('fetch', vi.fn(fakeModel));
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    stdout.mockRestore();
    process.env = realEnv;
  });

  it('logs passed_first_time when the first draft is good', async () => {
    const { shown, outcomes } = await turn([GOOD]);
    expect(shown).toBe(GOOD);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      agent: 'tutor',
      outcome: 'passed_first_time',
      firstFailures: [],
      shownFailures: [],
      model: 'test-model',
    });
  }, 60_000);

  it('logs repaired when the second draft fixes the first', async () => {
    const { shown, outcomes } = await turn([FILLER, GOOD]);
    expect(shown).toBe(GOOD);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      outcome: 'repaired',
      firstFailures: ['filler'],
      shownFailures: [],
    });
  }, 60_000);

  it('logs shown_although_failed when the repair fails too', async () => {
    const { shown, outcomes } = await turn([FILLER, FILLER_AGAIN]);
    expect(shown).toBe(FILLER_AGAIN);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      outcome: 'shown_although_failed',
      firstFailures: ['filler'],
      shownFailures: ['filler'],
    });
  }, 60_000);

  it('logs shown_although_failed when the repair call returns nothing', async () => {
    const { shown, outcomes } = await turn([FILLER]);
    expect(shown).toBe(FILLER);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ outcome: 'shown_although_failed' });
  }, 60_000);

  it('never puts the question or the reply in the outcome line', async () => {
    const { outcomes } = await turn([FILLER, FILLER_AGAIN]);
    const line = JSON.stringify(outcomes);
    expect(outcomes).toHaveLength(1);
    expect(line).not.toMatch(/[\u0590-\u05FF]/);
    expect(line).not.toContain('user_test');
  }, 60_000);
});
