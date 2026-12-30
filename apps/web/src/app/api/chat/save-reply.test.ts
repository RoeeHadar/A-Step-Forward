/**
 * The tutor's reply is saved after the response has been sent. Next.js keeps the
 * server alive only for the promise the `after()` callback returns, so that
 * promise must not settle before the reply is in the database.
 * Runs the real chat route; the request APIs, the save and the model are fake.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runChatTurn } from '@/test-utils/chat-turn';

const fake = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => unknown>,
  saved: [] as string[],
  breakStream: false,
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: (callback: () => unknown) => fake.afterCallbacks.push(callback) }));
vi.mock('@/lib/neon-db', async (original) => ({
  ...(await original<object>()),
  recordChatTurn: async (_user: string, _agent: string, role: string, content: string) => {
    if (role !== 'assistant') return;
    await new Promise((resolve) => setTimeout(resolve, 100)); // a slow database
    fake.saved.push(content);
  },
}));
vi.mock('@/lib/learner-llm-errors', async (original) => {
  const real = await original<typeof import('@/lib/learner-llm-errors')>();
  return {
    ...real,
    buildChatFailureMessage: (...args: Parameters<typeof real.buildChatFailureMessage>) => {
      if (fake.breakStream) {
        fake.breakStream = false;
        throw new Error('stream broke');
      }
      return real.buildChatFailureMessage(...args);
    },
  };
});

const REPLY = 'הנגזרת של $x^2$ היא $2x$, לפי כלל החזקה.';
const realEnv = { ...process.env };
const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

function fakeModel(_url: unknown, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body)) as { stream?: boolean };
  if (!body.stream) {
    return Promise.resolve(Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] }));
  }
  const sse =
    `data: ${JSON.stringify({ choices: [{ delta: { content: REPLY } }] })}\n\n` +
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n` +
    'data: [DONE]\n\n';
  return Promise.resolve(new Response(sse, { status: 200 }));
}

/** Send one question, then do what Next.js does: await what each callback returns. */
async function turnThenAfter() {
  const { POST } = await import('./route');
  const shown = await runChatTurn(POST, { message: 'מה הנגזרת של x בריבוע?' });
  expect(fake.afterCallbacks).toHaveLength(1);
  expect(fake.saved).toEqual([]);
  await fake.afterCallbacks[0]!();
  return shown;
}

describe('saving the reply after the response', () => {
  beforeEach(() => {
    fake.afterCallbacks.length = 0;
    fake.saved.length = 0;
    fake.breakStream = false;
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    delete process.env.NVIDIA_API_KEY;
    process.env.LLM_BASE_URL = 'https://llm.test/v1';
    process.env.LLM_API_KEY = 'test-key';
    process.env.LLM_PRIMARY_MODEL = 'test-model';
    process.env.LLM_FALLBACK_MODELS = 'test-model';
    process.env.LLM_CHEAP_MODEL = 'test-model';
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    stdout.mockRestore();
    process.env = realEnv;
  });

  it('is finished when the after() promise settles', async () => {
    vi.stubGlobal('fetch', fakeModel);
    expect(await turnThenAfter()).toBe(REPLY);
    expect(fake.saved).toEqual([REPLY]);
  }, 60_000);

  it('is finished when the stream broke and the learner got a fallback', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: { message: 'down' } }, { status: 500 }));
    fake.breakStream = true;
    const shown = await turnThenAfter();
    expect(fake.breakStream).toBe(false);
    expect(shown).not.toBe('');
    expect(fake.saved).toHaveLength(1);
  }, 60_000);
});
