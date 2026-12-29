/**
 * When a save fails, Postgres quotes the failing row in the error. These run the
 * real save code and the real Neon driver; only its HTTP reply is fake. Each case
 * checks that the failure was logged, and that the quoted row was not.
 */
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'user_test' }) }));

const SECRET = 'zq7x';
const realUrl = process.env.DATABASE_URL;
let logged: string[] = [];

describe('failed saves do not log the learner’s text', () => {
  beforeEach(() => {
    logged = [];
    vi.resetModules();
    process.env.DATABASE_URL = 'postgresql://u:p@db.test/asf';
    vi.stubGlobal('fetch', async () =>
      Response.json(
        {
          message: 'null value in column "x" violates not-null constraint',
          code: '23502',
          detail: `Failing row contains (user_test, ${SECRET}).`,
          where: `JSON data, line 1: ${SECRET}`,
        },
        { status: 400 },
      ),
    );
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        // inspect() is how Node prints an error object, extra fields included.
        logged.push(args.map((a) => (typeof a === 'string' ? a : inspect(a))).join(' '));
      });
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (realUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = realUrl;
  });

  function expectSafeLog(tag: string) {
    const logs = logged.join('\n');
    expect(logs).toContain(tag);
    expect(logs).toContain('23502');
    expect(logs).not.toContain(SECRET);
  }

  const profile = { goal: SECRET, subjects: ['math'], background_notes: SECRET };
  const post = (path: string) =>
    new Request(`http://test.local${path}`, { method: 'POST', body: JSON.stringify(profile) });

  it('onboarding submit', async () => {
    const { POST } = await import('@/app/api/onboarding/submit/route');
    expect((await POST(post('/api/onboarding/submit'))).status).toBe(500);
    expectSafeLog('[onboarding/submit]');
  }, 60_000);

  it('chat turn', async () => {
    const { recordChatTurn } = await import('./neon-db');
    await recordChatTurn('user_test', 'tutor', 'user', SECRET);
    expectSafeLog('recordChatTurn failed');
  }, 60_000);
});
