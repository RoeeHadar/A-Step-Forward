/**
 * A failed turn is asked again with a smaller prompt only when the provider said
 * the prompt was too large. Runs the real chat route with a long prompt; only
 * the request APIs, the learner's rows and the model's HTTP replies are fake.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseLogLines, runChatTurn } from '@/test-utils/chat-turn';
import { CHAT_CONTEXT } from '@/lib/chat-context-policy';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));
vi.mock('@/lib/neon-db', async (original) => {
  const { evalLearner, learnerDb } = await import('@/evals/tutor/learner');
  evalLearner.current = {
    mode: 'direct',
    history: Array.from({ length: 6 }, (_, i) => ({
      role: i % 2 ? ('assistant' as const) : ('user' as const),
      content: 'הנגזרת של $x^2$ היא $2x$ לפי כלל החזקה. '.repeat(30),
    })),
  };
  return {
    ...(await original<object>()),
    ...learnerDb,
    getLearnerPersona: async () => ({ text: 'לומד מומצא שמעדיף הסברים קצרים. '.repeat(100) }),
    // Fills the prompt close to its limit.
    fetchLessonAgentHintsByConceptIds: async (ids: string[]) => [
      { concept_id: ids[0], agent_hints: { key_insights: ['נקודה מומצאת. '.repeat(180), 'עוד נקודה מומצאת. '.repeat(140)] } },
    ],
    fetchAgentNotes: async (_id: string, _agent: string, limit: number) =>
      Array.from({ length: limit }, (_, i) => ({
        id: String(i),
        kind: 'observation',
        content: 'הערה מומצאת על דרך הלימוד. '.repeat(12),
      })),
  };
});

vi.mock('@/lib/concept-resolver', async (original) => ({
  ...(await original<object>()),
  resolveConceptsWithClassifier: async () => ({
    concepts: [{ id: 'derivatives_intro', name: 'Derivatives', prerequisites: [] }],
    tier: 'exact',
  }),
}));

const realEnv = { ...process.env };
const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
let systemChars: number[] = [];

async function turn(status: number, error: object) {
  systemChars = [];
  stdout.mockClear();
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      stream?: boolean;
      messages: Array<{ content: string }>;
    };
    if (body.stream) systemChars.push(body.messages[0]!.content.length);
    return Response.json({ error }, { status });
  });
  const { POST } = await import('./route');
  await runChatTurn(POST, { message: 'תסביר לי איך גוזרים את x בריבוע צעד אחר צעד', topic: 'derivatives' });
  return parseLogLines(stdout.mock.calls).filter((l) => l.message?.includes('minimal context'));
}

describe('retry with a smaller prompt', () => {
  beforeEach(() => {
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

  it.each([
    [404, { code: 'model_not_found', message: 'The model does not exist' }],
    [410, { message: 'Gone' }],
    [400, { code: 'model_decommissioned', message: 'The model has been decommissioned' }],
    [500, { message: 'Internal server error' }],
  ])('does not ask again after HTTP %i %o', async (status, error) => {
    const retries = await turn(status, error);
    // The old rule only fired on prompts this long, so a short one proves nothing.
    expect(systemChars[0]).toBeGreaterThan(CHAT_CONTEXT.maxSystemChars * 0.85);
    expect(retries).toEqual([]);
    expect(new Set(systemChars).size).toBe(1);
  }, 60_000);

  it.each([
    [413, { message: 'Request too large' }],
    [400, { code: 'context_length_exceeded', message: 'Please reduce the length of the messages' }],
  ])('asks once more with less after HTTP %i %o', async (status, error) => {
    const retries = await turn(status, error);
    expect(retries).toHaveLength(1);
    expect(systemChars.at(-1)).toBeLessThan(systemChars[0]!);
  }, 60_000);
});
