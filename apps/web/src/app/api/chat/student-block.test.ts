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
  mastery: {} as Record<string, number>,
  saved: [] as string[],
  persona: '',
  past: [] as unknown[],
  notes: [] as object[],
  due: [] as object[],
  later: [] as Array<() => Promise<void>>,
  practised: [] as string[],
  ways: null as object | null,
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({
  after: (task: unknown) => {
    if (typeof task === 'function') student.later.push(task as () => Promise<void>);
  },
}));
vi.mock('@/lib/neon-db', async (original) => {
  const { learnerDb } = await import('@/evals/tutor/learner');
  return {
    ...(await original<object>()),
    ...learnerDb,
    getLearnerProfile: async (id: string) => ({
      ...(await learnerDb.getLearnerProfile(id)),
      ...student.profile,
    }),
    getConceptMastery: async () => student.mastery,
    getDueReviews: async () => student.due,
    markAtomPracticed: async (_id: string, atom: string) => void student.practised.push(atom),
    getLearnerPersona: async () =>
            student.longHistory
        ? { text: 'לומד מומצא שמעדיף הסברים קצרים. '.repeat(100) }
        : { text: student.persona },
    appendLearnerPersonaLine: async (_id: string, section: string, line: string) => {
      student.saved.push(line);
      student.persona = `## ${section}\n- ${line}`;
    },
    fetchAgentNotes: async (_id: string, _agent: string, limit: number) =>
      student.longHistory
        ? Array.from({ length: limit }, (_, i) => ({
            id: String(i),
            kind: 'strategy',
            content: 'הערה מומצאת על דרך הלימוד. '.repeat(12),
          }))
        : student.notes.slice(0, limit),
  };
});
vi.mock('@/lib/chat-memory-load', async () => {
  const { buildChatMemory } = await import('@/lib/chat-memory');
  return { loadChatMemory: async () => buildChatMemory(student.past as never) };
});
// Checks the open exercise against its stored row; there is no database here.
vi.mock('@/lib/practice-session', async (original) => ({
  ...(await original<object>()),
  resolveTrustedPracticeChatContext: async (_id: string, client: object) => client,
}));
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

vi.mock('@/lib/student-ways-load', () => ({
  loadStudentWays: async (ids: string[]) => {
    if (student.ways === null) throw new Error('made-up failure');
    return new Map(ids.map((id) => [id, student.ways]));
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

async function ask(agent: string, opts: { topic?: string; tooLarge?: boolean; message?: string; practiceContext?: object } = {}) {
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
  const { message = QUESTION, topic, practiceContext } = opts;
  const shown = await runChatTurn(POST, { message, agent, topic, practiceContext });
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
      mastery: {},
      saved: [],
      persona: '',
      past: [],
      notes: [],
      due: [],
      later: [],
      practised: [],
      ways: null,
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

  it('is told which form of explanation to try, and nothing when that is unknown', async () => {
    const HEADER = '## Form of explanation to try first';
    expect((await ask('tutor')).prompts[0]).not.toContain(HEADER);
    const known = { sure: 'guess', main: 'graph', second: null, byWay: {} };
    student.ways = { understand: known, solve: known, teacher: null, evidence: [] };
    const { prompts, shown } = await ask('tutor');
    expect(prompts[0]).toContain(`${HEADER}\n- Start from a graph`);
    expect(JSON.stringify(shown)).not.toContain('Form of explanation');
  }, 60_000);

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

  it.each(['tutor', 'coach'])(
    '%s keeps the open exercise and the rule not to reveal it, over the limit',
    async (agent) => {
      student.longHistory = true;
      student.profile = { mental_state: { anxiety: 8 }, next_test_date: '2099-01-01' };
      const { prompts, blocks } = await ask(agent, {
        message: 'אני לא מבין מה לעשות בשאלה הזאת, מה התשובה?',
        practiceContext: {
          session_id: 's', item_id: 'i', concept_id: 'derivatives_intro', kind: 'mcq',
          difficulty: 'medium', hint_step: 0, item_graded: false,
          stem_en: 'Made-up stem. '.repeat(40), stem_he: 'שאלה מומצאת. '.repeat(40),
        },
      });
      expect(prompts[0]!.length).toBeLessThanOrEqual(CHAT_CONTEXT.maxSystemChars);
      expect(prompts[0]).toContain('NEVER reveal the final');
      expect(prompts[0]).toContain('שאלה מומצאת');
      expect(prompts[0]).toContain('## Solver reveal policy');
      expect(blocks[0]).toContain('THIS QUESTION');
    },
    60_000,
  );

  it('the status briefing keeps topics known only from lessons, unless answers disagree', async () => {
    student.answers = answers('limits', 'yyyy');
    student.mastery = { limits: 0.2, derivatives_intro: 0.3, integrals_intro: 0.75 };
    const { prompts } = await ask('mentor');
    const gaps = prompts[0]!.split('\n').find((l) => l.startsWith('- פערים'));
    const strengths = prompts[0]!.split('\n').find((l) => l.startsWith('- חוזקות'));
    expect(gaps).toContain('נגזר');
    expect(gaps).not.toContain('גבול');
    expect(strengths).toContain('גבול');
    expect(strengths).toContain('אינטגרל');
  }, 60_000);

  // Integration techniques are outside the 5-unit exams, but part of university Calculus 1.
  it.each([
    ['bagrut_math_5', 'integrals_techniques', false],
    ['bagrut_math_5', 'uni_integration_techniques', false],
    ['calculus1', 'integrals_techniques', true],
  ])('goal %s: %s is offered: %s', async (goal_key, topic, offered) => {
    student.answers = [];
    student.profile = { goal: goal_key, points_group: goal_key === 'calculus1' ? 'calc1' : '5pt', personality_profile: { goal_key } };
    student.mastery = { [topic]: 0.1, derivatives_intro: 0.3 };
    student.due = [topic, 'derivatives_intro'].map((concept_id) => ({
      atom_id: `${concept_id}_atom`,
      concept_id,
      concept_name: concept_id,
      concept_name_he: null,
      last_score: 0.4,
      times_practiced: 3,
    }));
    const mentor = (await ask('mentor')).prompts[0]!;
    const gaps = mentor.split('\n').find((l) => l.startsWith('- פערים'))!;
    expect(gaps).toContain('נגזר');
    expect(/אינטגר/.test(gaps)).toBe(offered);
    const coach = (await ask('coach')).prompts[0]!;
    const queue = coach.split(/\n(?=## )/).find((s) => s.startsWith('## Spaced-repetition'))!;
    expect(queue).toContain('derivatives_intro');
    expect(queue.includes(topic)).toBe(offered);
  }, 60_000);

  it('"too easy" marks the review the coach offered, not a hidden one', async () => {
    student.due = ['integrals_techniques', 'derivatives_intro'].map((concept_id) => ({
      atom_id: `${concept_id}_atom`,
      concept_id,
      concept_name: concept_id,
      concept_name_he: null,
      last_score: 0.4,
      times_practiced: 3,
    }));
    await ask('coach', { message: 'זה קל מדי, תן משהו קשה יותר' });
    await Promise.all(student.later.map((task) => task()));
    expect(student.practised).toEqual(['derivatives_intro_atom']);
  }, 60_000);

  it('the learning path leaves out what is outside a 3-unit exam', async () => {
    const path = async (goal_key: string, points_group: string) => {
      student.profile = { goal: goal_key, points_group, subjects: ['math'], personality_profile: { goal_key } };
      const { prompts } = await ask('coach', { topic: 'trigonometry_ratios' });
      return prompts[0]!.split(/\n(?=## )/).find((s) => s.startsWith('## Learning-plan snapshot'))!;
    };
    expect(await path('university_prep', '')).toContain('[triangles_congruence]');
    const three = await path('bagrut_math_3', '3pt');
    expect(three).toMatch(/^- \[/m);
    expect(three).not.toContain('[triangles_congruence]');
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

  it('saves "remember that" and already follows it in the same reply', async () => {
    const { prompts } = await ask('tutor', { message: 'תזכור שאני מעדיף להתחיל מדוגמה' });
    expect(student.saved).toEqual(['להתחיל מדוגמה']);
    expect(prompts[0]).toMatch(/shared persona\)\n+### מה ביקשתי לזכור\n- להתחיל מדוגמה/);
  }, 60_000);

  it.each(['tutor', 'coach'])('%s keeps the request when the prompt is long', async (agent) => {
    student.persona = `## מה ביקשתי לזכור\n- להתחיל מדוגמה\n\n## שלי\n${'- שורה מומצאת על הלימוד שלי\n'.repeat(80)}`;
    student.past = [{ content: 'מה זה נגזרת?', sessionId: 'a', at: new Date().toISOString() }];
    const { prompts } = await ask(agent, { topic: 'derivatives_intro' });
    expect(prompts[0]).toContain('### מה ביקשתי לזכור\n- להתחיל מדוגמה');
  }, 60_000);

  it('a note on the topic of the question is used before nine more important ones', async () => {
    const note = (i: number, content: string, topic: string | null, importance: number) => ({
      id: String(i), kind: 'preference', content, importance, related_concept_id: topic,
    });
    student.notes = [
      ...Array.from({ length: 9 }, (_, i) => note(i, `הערה כללית ${i}`, null, 5)),
      note(9, 'הערה על הנושא הזה', 'derivatives_intro', 1),
    ];
    const { prompts } = await ask('tutor', { topic: 'derivatives_intro' });
    expect(prompts[0]).toContain('הערה על הנושא הזה');
    expect(prompts[0]).not.toContain('הערה כללית 8');
  }, 60_000);

  // The coach also gets notes in its tool pack and in the digest from other agents.
  it.each([
    ['tutor', 'תסביר לי מה זה נגזרת', 'integrals_techniques', false],
    ['coach', 'תסביר לי מה זה נגזרת', 'integrals_techniques', false],
    ['tutor', 'מה אתה זוכר עליי בנושא נגזרת?', 'integrals_techniques', false],
    ['tutor', 'תסביר לי מה זה נגזרת', 'uni_integration_techniques', false],
    ['tutor', 'integration by parts, how?', 'integrals_techniques', true],
    // Names no topic, so it may be a follow-up on that very one.
    ['tutor', 'לא הבנתי, תסביר שוב', 'integrals_techniques', true],
  ])('%s, asked "%s": a note on %s, outside the 5-unit exams', async (agent, message, id, shown) => {
    student.notes = [
      { id: '1', kind: 'misconception', content: 'הערה על אינטגרציה', importance: 5, related_concept_id: id },
      { id: '2', kind: 'misconception', content: 'הערה על לוגריתמים', importance: 5, related_concept_id: 'logarithms' },
    ];
    const { prompts } = await ask(agent, { message });
    expect(prompts[0]!.includes('הערה על אינטגרציה')).toBe(shown);
    expect(prompts[0]).toContain('הערה על לוגריתמים');
  }, 60_000);

  it('saves nothing from an ordinary question', async () => {
    await ask('tutor');
    expect(student.saved).toEqual([]);
  }, 60_000);

  it.each(['tutor', 'coach', 'mentor', 'reviewer'])('%s hears what was unclear in earlier chats', async (agent) => {
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
    student.answers = answers('limits', 'yyyy');
    student.past = ['מה זה נגזרת?', 'לא הבנתי', 'עדיין לא הבנתי'].map((content) => ({ content, sessionId: 'a', at }));
    const { prompts } = await ask(agent);
    expect(prompts[0]).toMatch(/## From earlier chats[\s\S]*נגזר[^\n]*did not understand 2 times, last 3 days ago/);
    expect(prompts[0]).not.toContain('עדיין לא הבנתי');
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
