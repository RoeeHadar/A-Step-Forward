/**
 * Server logs must never hold what a learner wrote (some learners are children).
 * Runs the real chat route; only the request APIs and the model's HTTP replies are
 * fake. Each case first checks that its log line was written, so it cannot pass
 * just because the code that logs was never reached.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));

const SECRET = 'zq7x';
const QUESTION = `${SECRET} why does the ball slow down when thrown upward?`;

const realEnv = { ...process.env };
let logged: string[] = [];

/** Send QUESTION through the route and return everything the server logged. */
async function logsOfTurn(modelReply: () => Response): Promise<string> {
  vi.stubGlobal('fetch', async () => modelReply());
  const { POST } = await import('./route');
  const res = await POST(
    new Request('http://test.local/api/chat', {
      method: 'POST',
      body: JSON.stringify({ agent: 'tutor', messages: [{ role: 'user', content: QUESTION }] }),
    }),
  );
  expect(res.status).toBe(200);
  await res.text();
  return logged.join('\n');
}

describe('chat logs never hold the learner’s words', () => {
  beforeEach(() => {
    logged = [];
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    process.env.LLM_BASE_URL = 'https://llm.test/v1';
    process.env.LLM_API_KEY = 'test-key';
    process.env.LLM_PRIMARY_MODEL = 'test-model';
    process.env.LLM_FALLBACK_MODELS = 'test-model';
    process.env.LLM_CHEAP_MODEL = 'test-model';
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      logged.push(String(chunk));
      return true;
    });
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      });
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    process.env = { ...realEnv };
  });

  it('when every model fails', async () => {
    const logs = await logsOfTurn(() => new Response('down', { status: 500 }));
    expect(logs).toContain('chat: all LLM attempts failed');
    expect(logs).not.toContain(SECRET);
  }, 60_000);

  it('when the provider error quotes the request', async () => {
    const logs = await logsOfTurn(() =>
      Response.json(
        {
          error: {
            message: `could not parse: ${QUESTION}`,
            type: 'invalid_request_error',
            code: 'json_validate_failed',
            failed_generation: `{"query":"${QUESTION}"}`,
          },
        },
        { status: 400 },
      ),
    );
    expect(logs).toContain('llm: request non-ok');
    expect(logs).toContain('json_validate_failed');
    expect(logs).not.toContain(SECRET);
  }, 60_000);
});
