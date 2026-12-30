/** What the real chat route tells the model about a made-up student on an ordinary question. */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_CONTEXT } from '@/lib/chat-context-policy';
import { resetLLMConfigCache } from '@/lib/llm-provider';
import { buildStudentPicture, type AnswerRecord } from '@/lib/student-picture';
import type { LearnerProfileRow } from '@/lib/neon-db';
import { runChatTurn } from '@/test-utils/chat-turn';

const student = vi.hoisted(() => ({
  answers: [] as unknown[],
  profile: {} as object,
  picture: 'ok' as 'ok' | 'fails',
  longHistory: false,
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
    getLearnerProfile: async (id: string) => ({
      ...(await learnerDb.getLearnerProfile(id)),
      ...student.profile,
    }),
    getLearnerPersona: async () =>
      student.longHistory ? { text: 'לומד מומצא שמעדיף הסברים קצרים. '.repeat(100) } : null,
    fetchAgentNotes: async (_id: string, _agent: string, limit: number) =>
      student.longHistory
        ? Array.from({ length: limit }, (_, i) => ({
            id: String(i),
            kind: 'strategy',
            content: 'הערה מומצאת על דרך הלימוד. '.repeat(12),
          }))
        : [],
  };
});
vi.mock('@/lib/student-picture-load', () => ({
  loadStudentPicture: async (_id: string, loaded: { profile: LearnerProfileRow }) => {
    if (student.picture === 'fails') throw new Error('made-up failure');
    return buildStudentPicture({
      profile: loaded.profile,
      mastery: [],
      answers: student.answers as AnswerRecord[],
      activeWeekConceptIds: [],
    });
  },
}));

const GOOD = 'הנגזרת מתארת את קצב השינוי של הפונקציה בכל נקודה. נתחיל מדוגמה קצרה.';
const QUESTION = 'תסביר לי מה זה נגזרת';
const realEnv = { ...process.env };

function answers(conceptId: string, pattern: string): AnswerRecord[] {
  return [...pattern].map((c) => ({
    conceptId,
    correct: c === 'y',
    at: new Date(Date.now() - 86_400_000).toISOString(),
    source: 'practice',
    questionId: null,
    hintsUsed: 0,
    gaveUp: false,
  }));
}

async function ask(agent: string, opts: { topic?: string; tooLarge?: boolean } = {}) {
  const prompts: string[] = [];
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      stream?: boolean;
      messages: Array<{ content: string }>;
    };
    if (opts.tooLarge) {
      if (body.stream) prompts.push(body.messages[0]!.content);
      return Response.json({ error: { message: 'Request too large' } }, { status: 413 });
    }
    if (!body.stream) return Response.json({ choices: [{ message: { content: '{"ids":[]}' } }] });
    prompts.push(body.messages[0]!.content);
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: GOOD } }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  const { POST } = await import('./route');
  const shown = await runChatTurn(POST, { message: QUESTION, agent, topic: opts.topic });
  return { prompts, shown, blocks: prompts.map(studentBlock) };
}
const studentBlock = (prompt: string) =>
  prompt.split(/\n(?=## )/).filter((s) => s.startsWith('## This student')).join('');

describe('the student in the chat prompt', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    process.env.LLM_BASE_URL = 'https://llm.test/v1';
    process.env.LLM_API_KEY = 'test-key';
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    resetLLMConfigCache();
    Object.assign(student, {
      answers: [...answers('derivatives_intro', 'nnyn'), ...answers('limits', 'yyyy')],
      profile: {},
      picture: 'ok',
      longHistory: false,
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env = realEnv;
  });

  it.each(['tutor', 'coach', 'mentor', 'reviewer'])(
    '%s knows the level and the topics on an ordinary question',
    async (agent) => {
      const { blocks } = await ask(agent);
      expect(blocks[0]).toContain('5 יח');
      expect(blocks[0]).toMatch(/נגזר[^\n]*\(1 of the last 4 right\)/);
      expect(blocks[0]).toMatch(/- Strong: [^\n]*גבול/);
    },
    60_000,
  );

  it('the lesson topic is the topic of the question', async () => {
    const { blocks } = await ask('tutor', { topic: 'derivatives_intro' });
    expect(blocks[0]).toMatch(/- THIS QUESTION, [^\n]*נגזר[^\n]*they struggle here/);
  }, 60_000);

  it('survives when the prompt is over its limit', async () => {
    student.longHistory = true;
    const { prompts, blocks } = await ask('coach', { topic: 'derivatives_intro' });
    // Something else was dropped, so this really was over the limit.
    expect(prompts[0]).not.toContain('## Relevant curriculum');
    expect(prompts[0]!.length).toBeLessThanOrEqual(CHAT_CONTEXT.maxSystemChars);
    expect(blocks[0]).toContain('THIS QUESTION');
  }, 60_000);

  it('is also in the shorter retry prompt', async () => {
    student.longHistory = true;
    const { prompts, blocks } = await ask('tutor', { tooLarge: true });
    expect(prompts.at(-1)!.length).toBeLessThan(prompts[0]!.length);
    expect(blocks.at(-1)).toContain('5 יח');
  }, 60_000);

  it('the chat still answers when the picture cannot be read', async () => {
    student.picture = 'fails';
    const { shown, blocks } = await ask('tutor');
    expect(blocks[0]).toBe('');
    expect(shown).toBe(GOOD);
  }, 60_000);

  it.each([
    [undefined, 'answer first', 'mode: **direct**'],
    ['socratic', 'Socratic guidance', 'mode: **socratic**'],
    ['direct', 'answer first', 'mode: **direct**'],
  ])('teaching mode %s', async (mode, preference, how) => {
    student.profile = { personality_profile: { tutor_mode: mode } };
    const { prompts } = await ask('tutor');
    expect(prompts[0]).toContain(preference);
    expect(prompts[0]).toContain(how);
  }, 60_000);
});
