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
  practiceRow: true,
  savedTurns: [] as string[],
  afterReply: [] as unknown[],
  reply: '',
  plan: null as object | null,
  longHistory: false,
  mastery: {} as Record<string, number>,
  saved: [] as string[],
  persona: '',
  past: [] as unknown[],
  notes: [] as object[],
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({
  after: (work: unknown) => {
    student.afterReply.push(work);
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
    getCurrentPlan: async () => student.plan,
    recordChatTurn: async (...args: unknown[]) => {
      student.savedTurns.push(JSON.stringify(args));
    },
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
  resolveTrustedPracticeChatContext: async (_id: string, client: object) =>
    student.practiceRow ? client : null,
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
      `data: ${JSON.stringify({ choices: [{ delta: { content: student.reply } }] })}\n\ndata: [DONE]\n\n`,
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
      practiceRow: true,
      savedTurns: [],
      afterReply: [],
      reply: GOOD,
      plan: null,
      longHistory: false,
      mastery: {},
      saved: [],
      persona: '',
      past: [],
      notes: [],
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

  it('is also in the shorter retry prompt', async () => {
    student.longHistory = true;
    const { prompts, blocks } = await ask('tutor', { tooLarge: true });
    expect(prompts.at(-1)!.length).toBeLessThan(prompts[0]!.length);
    expect(blocks.at(-1)).toContain('5 יח');
    expect(prompts.at(-1)).toContain('solve it completely');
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
    expect(prompts[0]).toMatch(/`### מה ביקשתי לזכור`[^\n]*comes before what they chose at sign-up/);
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
    [undefined, 'mode: **direct**'],
    ['socratic', 'mode: **socratic**'],
    ['direct', 'mode: **direct**'],
  ])('teaching mode %s is said once', async (mode, how) => {
    student.profile = { personality_profile: { tutor_mode: mode } };
    const { prompts } = await ask('tutor');
    expect(prompts[0]).toContain(how);
    expect(prompts[0]!.match(/direct explanations|Dialogue mode|LEARNER PREFERENCE/g)).toHaveLength(1);
  }, 60_000);

  it('a student who asks for a solution is not also told to wait for one', async () => {
    const { prompts } = await ask('tutor', { message: 'תן לי פתרון מלא: מצא קיצון של x^3-3x^2' });
    expect(prompts[0]).toContain('## THIS TURN — worked solution');
    expect(prompts[0]).toContain('solve it completely');
    expect(prompts[0]).not.toMatch(/hint ladder|Do NOT skip|cycles/i);
  }, 60_000);

  it.each([
    ['tutor', true], ['coach', true], ['mentor', true], ['reviewer', true],
    ['tutor', false], ['coach', false], ['mentor', false], ['reviewer', false],
  ])('%s gives hints only on an open exercise, its row found: %s', async (agent, found) => {
    student.practiceRow = found;
    const { prompts } = await ask(agent, {
      // The site can compute this one, and must not hand over the number.
      message: 'תן לי פתרון מלא. ממוצע של 5 ציונים. הציונים: 70, 80, 90, 85. רוצים ממוצע 84. מה החסר?',
      practiceContext: {
        session_id: 's', item_id: 'i', concept_id: 'derivatives_intro', kind: 'mcq',
        difficulty: 'medium', hint_step: 0, item_graded: false, stem_en: 'Stem', stem_he: 'שאלה',
      },
    });
    expect(prompts[0]).toMatch(/NEVER reveal/);
    expect(prompts[0]).not.toMatch(/worked solution \(mandatory\)|solve it completely|\$95\$/i);
  }, 60_000);

  it.each([
    [true, true], [false, true], [true, false],
  ])('the site adds the computed answer only when no exercise is open (row found %s, open %s)', async (found, open) => {
    student.practiceRow = found;
    student.reply = 'רמז: סכום הציונים הידועים הוא 325. מה חסר כדי להגיע לסכום הרצוי?';
    const { shown } = await ask('tutor', {
      message: 'ממוצע של 5 ציונים. הציונים: 70, 80, 90, 85. רוצים ממוצע 84. מה החסר?',
      practiceContext: open
        ? {
            session_id: 's', item_id: 'i', concept_id: 'statistics_descriptive', kind: 'numeric',
            difficulty: 'medium', hint_step: 0, item_graded: false, stem_en: 'Stem', stem_he: 'שאלה',
          }
        : undefined,
    });
    await Promise.all(student.afterReply.map((w) => (typeof w === 'function' ? w() : w)));
    const saved = student.savedTurns.at(-1);
    expect(saved).toContain('325');
    expect([shown.includes('$95$'), saved!.includes('$95$')]).toEqual([!open, !open]);
  }, 60_000);

  it('the status text names only the topics of the active week', async () => {
    const week = (n: number, id: string, status: string) => ({
      week_number: n, status,
      concepts: [{ concept_id: id, name: id, name_he: null, kind: 'new', mastery: null }],
    });
    student.plan = {
      id: 'p', goal: 'g', start_date: '2026-12-20', end_date: null,
      weeks: [week(1, 'vectors_2d', 'completed'), week(2, 'trigonometry_equations', 'active')],
    };
    const { shown } = await ask('mentor', { message: 'מה הסטטוס הנוכחי שלי' });
    expect(shown).toContain('משוואות טריגונומטריות');
    expect(shown).not.toMatch(/וקטורים|vectors/);
  }, 60_000);

  it('"continue" after a hint goes on with hints', async () => {
    const { prompts } = await ask('tutor', { message: 'תמשיך' });
    expect(prompts[0]).toContain('the next hint, not with the solution');
    expect(prompts[0]).not.toContain('Solve to the end');
  }, 60_000);

  it.each([
    ['mentor', 'יש לי שעה היום. מה כדאי לי לעשות?', '## THIS TURN — what to do now'],
    ['tutor', 'אני לחוץ מהמבחן ולא ישן בלילה', '## THIS TURN — pressure family'],
  ])('%s asks the model, and does not send the fixed status text: %s', async (agent, message, turn) => {
    const { prompts, shown } = await ask(agent, { message });
    expect(prompts[0]).toContain(turn);
    expect(shown).toBe(GOOD);
    expect(prompts[0]!.match(/^הצעד הבא המומלץ עכשיו: .*$/m)?.[0]).toMatch(/נגזרות/);
  }, 60_000);

  it('a question about their status still gets the fixed text', async () => {
    const { prompts, shown } = await ask('mentor', { message: 'מה הסטטוס הנוכחי שלי' });
    expect(prompts).toEqual([]);
    expect(shown).toContain('הצעד הבא');
    expect(shown).not.toContain('derivatives_intro');
  }, 60_000);

  it('teaches when no lesson was found, instead of refusing', async () => {
    const { prompts } = await ask('tutor');
    expect(prompts[0]).toContain('Teach the standard method of Israeli schools');
    expect(prompts[0]).not.toMatch(/refuse|THIN|not citing/);
  }, 60_000);
});
