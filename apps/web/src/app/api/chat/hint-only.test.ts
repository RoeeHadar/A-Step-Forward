/** A learner who asks for only a hint: what the real chat route tells the model, and shows. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resetLLMConfigCache } from '@/lib/llm-provider';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));

const HINT_REPLY = 'רמז: נסו להוריד גובה מקצה הבסיס הקצר. איזה משולש נוצר ליד השוק?';
const TRAPEZOID = 'טרפז שווה שוקיים עם בסיסים 6 ו-12 ושוקיים 5. מה השטח שלו?';
const realEnv = { ...process.env };

async function ask(message: string, agent = 'tutor', tooLargeOnce = false) {
  let system = '';
  let refused = '';
  let rejecting = tooLargeOnce;
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      stream?: boolean;
      messages: Array<{ content: string }>;
    };
    if (!body.stream && rejecting && system) return new Response('', { status: 413 });
    if (!body.stream) return Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] });
    const previous = system;
    system = body.messages[0]!.content;
    // Refuse the full prompt from every model, then accept the shorter rebuild.
    if (rejecting && (!previous || previous === system)) {
      refused = system;
      return new Response('', { status: 413 });
    }
    rejecting = false;
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: HINT_REPLY } }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  const { POST } = await import('./route');
  const res = await POST(
    new Request('http://test.local/api/chat', {
      method: 'POST',
      body: JSON.stringify({ agent, messages: [{ role: 'user', content: message }] }),
    }),
  );
  const shown = (await res.text())
    .split('\n')
    .filter((l) => l.startsWith('0:'))
    .map((l) => JSON.parse(l.slice(2)) as string)
    .join('');
  return { system, refused, shown };
}

describe('hint-only requests in the chat route', () => {
  beforeAll(() => {
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    process.env.LLM_BASE_URL = 'https://llm.test/v1';
    process.env.LLM_API_KEY = 'test-key';
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    resetLLMConfigCache();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env = realEnv;
  });

  it('tells the tutor to give one hint, not a worked solution', async () => {
    const { system } = await ask(
      'אל תגלה לי את הפתרון, רק רמז: איך מתחילים לפתור את x^2 - 7x + 12 = 0?',
    );
    expect(system).toContain('## THIS TURN — hint only');
    expect(system).not.toContain('## THIS TURN — worked solution');
    expect(system).not.toContain('Interaction mode: WORKED SOLUTION');
  }, 60_000);

  it('keeps the hint instruction when the prompt is rebuilt shorter', async () => {
    const { system, refused, shown } = await ask(`תן רמז: ${TRAPEZOID}`, 'tutor', true);
    expect(shown).toBe(HINT_REPLY);
    expect(refused).not.toBe('');
    expect(system.length).toBeLessThan(refused.length);
    expect(system).toContain('## THIS TURN — hint only');
  }, 60_000);

  it('still gives a worked solution when asked for one', async () => {
    const { system } = await ask('פתור את x^2 - 7x + 12 = 0 שלב אחר שלב');
    expect(system).toContain('## THIS TURN — worked solution');
    expect(system).not.toContain('## THIS TURN — hint only');
  }, 60_000);

  it.each(['tutor', 'coach'])('%s: does not give the model or the learner the answer', async (agent) => {
    const { system, shown } = await ask(`תן לי רק רמז: ${TRAPEZOID}`, agent);
    expect(shown).toBe(HINT_REPLY);
    expect(system).not.toMatch(/=\s*36\b|expected[^\n]*36/i);
    expect(system).toMatch(/one hint/i);
  }, 60_000);

  it('still adds the checked answer when no hint was asked for', async () => {
    const { shown } = await ask(TRAPEZOID);
    expect(shown).toContain('נבדק מחדש');
    expect(shown).toContain('36');
  }, 60_000);
});
