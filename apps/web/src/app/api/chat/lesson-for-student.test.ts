/** Which lesson the real chat route loads and searches for a made-up 5-unit student. */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLLMConfigCache } from '@/lib/llm-provider';
import { runChatTurn } from '@/test-utils/chat-turn';

const seen = vi.hoisted(() => ({
  opened: [] as string[],
  hints: [] as string[],
  searches: [] as Array<{ student?: unknown; topics?: unknown }>,
  history: [] as Array<{ role: 'user' | 'assistant'; content: string }>,
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));
vi.mock('@/lib/neon-db', async (original) => {
  const { learnerDb } = await import('@/evals/tutor/learner');
  return {
    ...(await original<object>()),
    ...learnerDb,
    fetchRecentChatTurns: async () =>
      seen.history.map((t) => ({ ...t, agent: 'tutor', created_at: '2026-12-30T10:00:00Z' })),
    fetchLessonByConceptId: async (id: string) => {
      seen.opened.push(id);
      return null;
    },
    fetchLessonAgentHintsByConceptIds: async (ids: string[]) => {
      seen.hints.push(...ids);
      return [];
    },
  };
});
vi.mock('@/lib/rag-retrieve', async (original) => ({
  ...(await original<object>()),
  retrieveChunks: async (opts: object) => {
    seen.searches.push(opts);
    return [];
  },
}));

const realEnv = { ...process.env };
const ANSWER = 'הגבול הוא הערך שהפונקציה מתקרבת אליו. נתחיל מדוגמה קצרה.';

async function ask(message: string, topic?: string) {
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    const { stream } = JSON.parse(String(init?.body)) as { stream?: boolean };
    if (!stream) return Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] });
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: ANSWER } }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  const { POST } = await import('./route');
  await runChatTurn(POST, { message, agent: 'tutor', topic });
}

describe('the tutor of a 5-unit student', () => {
  beforeEach(() => {
    process.env.LLM_BASE_URL = 'https://llm.test/v1';
    process.env.LLM_API_KEY = 'test-key';
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    resetLLMConfigCache();
    Object.assign(seen, { opened: [], hints: [], searches: [], history: [] });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env = realEnv;
  });

  it('works from the 5-unit limits lesson, not the general one', async () => {
    await ask('תסביר לי איך פותרים גבולות באינסוף', 'limits');
    expect(seen.opened).toContain('limits_5pt');
    expect(seen.opened).not.toContain('limits');
    expect(seen.hints).toContain('limits_5pt');
    expect(seen.searches[0]).toMatchObject({
      student: { goalKeys: expect.arrayContaining(['bagrut_math_5']) },
      topics: { open: 'limits' },
    });
  }, 60_000);

  it('"I don’t get it" without an open lesson is about what they asked before', async () => {
    seen.history = [
      { role: 'user', content: 'מה זה לוגריתמים?' },
      { role: 'assistant', content: ANSWER },
    ];
    await ask('עדיין לא הבנתי, תסביר שוב לאט');
    expect(seen.searches[0]).toMatchObject({ topics: { question: [], open: 'logarithms' } });
  }, 60_000);
});
