/** The language the real chat route asks the model for, and what it does with a bad reply. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resetLLMConfigCache } from '@/lib/llm-provider';
import { runChatTurn } from '@/test-utils/chat-turn';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));

const GOOD = 'הנגזרת מתארת את קצב השינוי של הפונקציה בכל נקודה. נתחיל מדוגמה קצרה.';
const realEnv = { ...process.env };

async function ask(message: string, agent: string, replies: string[], topic?: string) {
  const prompts: string[] = [];
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      stream?: boolean;
      messages: Array<{ content: string }>;
    };
    if (!body.stream) return Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] });
    const content = replies[Math.min(prompts.length, replies.length - 1)];
    prompts.push(body.messages[0]!.content);
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  const { POST } = await import('./route');
  return { prompts, shown: await runChatTurn(POST, { message, agent, topic }) };
}

describe('reply language in the chat route', () => {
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

  it.each(['tutor', 'coach', 'mentor', 'reviewer'])(
    '%s: "stop answering in English" ends the prompt with the Hebrew rules',
    async (agent) => {
      const { prompts } = await ask('אל תענה לי באנגלית, מה זה נגזרת?', agent, [GOOD]);
      const last = prompts[0]!.split(/\n(?=## )/).at(-1)!;
      expect(last).toContain('## Response language: Hebrew');
      expect(prompts[0]).not.toContain('Respond in **English**');
    },
    60_000,
  );

  it('a bare formula is answered in Hebrew', async () => {
    const { prompts } = await ask('f(x) = ln(x)/x', 'tutor', [GOOD]);
    expect(prompts[0]).toContain('## Response language: Hebrew');
  }, 60_000);

  it('an English request still gets English', async () => {
    const { prompts } = await ask('Please explain what a derivative is', 'tutor', [
      'A derivative measures how fast a function changes at each point.',
    ]);
    expect(prompts[0]).toContain('Respond in **English**');
    expect(prompts[0]).not.toContain('## Response language: Hebrew');
  }, 60_000);

  it('names topics in Hebrew', async () => {
    const { prompts } = await ask('מה זה נגזרת?', 'tutor', [GOOD], 'derivatives_intro');
    expect(prompts[0]).toMatch(/\n- [^(\n]*נגזר[^(\n]*\(derivatives_intro\)/);
  }, 60_000);

  it('does not rewrite a reply for repeating the exercise the learner pasted', async () => {
    const reply = 'התרגיל Find the tangent line at the point מבקש את משוואת המשיק בנקודה.';
    const { prompts, shown } = await ask('Find the tangent line at the point. איך פותרים', 'tutor', [reply]);
    expect(prompts).toHaveLength(1);
    expect(shown).toBe(reply);
  }, 60_000);

  it('rewrites a half-English reply before the learner sees it', async () => {
    const bad = 'בוא נתחיל. The derivative tells us how fast the function changes at a point.';
    const { prompts, shown } = await ask('מה זה נגזרת?', 'tutor', [bad, GOOD]);
    expect(prompts).toHaveLength(2);
    expect(shown).toBe(GOOD);
  }, 60_000);
});
