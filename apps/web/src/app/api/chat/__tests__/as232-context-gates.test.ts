/**
 * AS-232: reach the AS-230 unreached chat-route sites (truncation notice,
 * profile anxiety/motivation typeof, pressure-family / worked-solution tails)
 * through the public POST handler. Fake DB, stub LLM, no network.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { truncationContinueNotice } from '@/lib/chat-context-policy';

const ANXIETY_HE =
  'בבגרות אבל יש עוד נושאים שעוד לא נגענו בהם, ואני מרגיש שאני לא מוכן מספיק ושלא אהיה מוכן בזמן';

const st = vi.hoisted(() => ({
  locale: 'en' as 'he' | 'en',
  afterJobs: [] as Promise<unknown>[],
  systems: [] as string[],
  reply: 'Here is a complete, short reply about the topic.',
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'as232-user', sessionClaims: { metadata: { age: 17 } } }),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (k === 'asf-locale' ? { value: st.locale } : undefined),
  }),
}));
vi.mock('next/server', () => ({
  after: (fn: () => unknown) => {
    st.afterJobs.push(
      Promise.resolve()
        .then(fn)
        .catch(() => undefined),
    );
  },
}));

const PROFILE = {
  learner_id: 'as232-user',
  goal: 'Bagrut physics',
  grade_level: '11',
  points_group: '5',
  subjects: ['physics'],
  hours_per_week: 6,
  preferred_style: 'socratic',
  attention_span: 25,
  self_scores: null,
  background_notes: null,
  next_test_name: 'Bagrut',
  next_test_date: '2026-06-01',
  final_goal_date: '2026-06-15',
  mental_state: { anxiety: 8, motivation: 6 },
  personality_profile: { goal_key: 'bagrut_physics' },
  weak_concepts: null,
  strong_concepts: null,
  wellbeing_plan_bias: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

vi.mock('@/lib/neon-db', async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  const empty = (k: string): unknown =>
    /Mastery$/.test(k) ? {} : /^(fetch|list|select)|s$/.test(k) ? [] : null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(orig)) {
    if (typeof v !== 'function' || /^[A-Z]/.test(k)) {
      out[k] = v;
      continue;
    }
    out[k] = (...a: unknown[]) => {
      try {
        const r = (v as (...x: unknown[]) => unknown)(...a);
        return r instanceof Promise
          ? r.then(
              (x) => x ?? empty(k),
              () => empty(k),
            )
          : (r ?? empty(k));
      } catch {
        return empty(k);
      }
    };
  }
  out.getLearnerProfile = async () => PROFILE;
  out.recordChatTurn = async () => undefined;
  out.appendAgentNote = async () => 'note-1';
  return out;
});

vi.mock('@/lib/learner-progress-briefing', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  composeLearnerStatusReply: () => null,
}));

vi.mock('@/lib/rag-retrieve', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  retrieveChunks: async () => [],
}));

vi.mock('@/lib/llm-provider', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  llmConfigured: () => true,
  toolCallingAvailable: () => false,
  llmStream: async function* (opts: { system?: string }) {
    if (opts?.system) st.systems.push(opts.system);
    yield st.reply;
  },
  llmComplete: async () => null,
  llmCompleteJson: async () => null,
  llmCompleteWithTools: async () => null,
}));

async function readWithTimeout(res: Response, ms: number) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let raw = '';
  const deadline = Date.now() + ms;
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const r = await Promise.race([
      reader.read(),
      new Promise<null>((ok) => {
        timer = setTimeout(() => ok(null), Math.max(0, deadline - Date.now()));
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (!r) break;
    if (r.done) return { raw, closed: true };
    raw += dec.decode(r.value, { stream: true });
  }
  try {
    reader.cancel();
  } catch {
    /* ignore */
  }
  return { raw, closed: false };
}

function visibleText(raw: string): string {
  return raw
    .split('\n')
    .filter((l) => l.startsWith('0:'))
    .map((l) => JSON.parse(l.slice(2)) as string)
    .join('');
}

let POST: (req: Request) => Promise<Response>;

describe('chat route context gates (AS-232)', () => {
  beforeAll(async () => {
    POST = (await import('@/app/api/chat/route')).POST;
  }, 30_000);

  beforeEach(() => {
    st.locale = 'en';
    st.systems = [];
    st.afterJobs = [];
    st.reply = 'Here is a complete, short reply about the topic.';
  });

  async function chat(message: string, agent = 'tutor') {
    const res = await POST(
      new Request('http://test.local/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: message }],
          agent,
          sessionId: 'as232-s1',
        }),
      }),
    );
    expect(res.status).toBe(200);
    const { raw, closed } = await readWithTimeout(res, 8000);
    expect(closed).toBe(true);
    return { raw, text: visibleText(raw), system: st.systems.join('\n') };
  }

  it('does not append the length-cap continue notice on a completed short reply', async () => {
    const { text } = await chat('What is the derivative of sin(x)?');
    expect(text).toContain('complete, short reply');
    expect(text).not.toContain(truncationContinueNotice('en').trim());
    expect(text).not.toContain('cut off due to length');
  }, 30_000);

  it('injects numeric test-anxiety and motivation into the tutor exam-anxiety prompt', async () => {
    const { system } = await chat(ANXIETY_HE);
    expect(system).toContain('Test anxiety: 8/10');
    expect(system).toContain('Motivation: 6/10');
  }, 30_000);

  it('adds the pressure-family turn instruction on a tutor exam-anxiety turn', async () => {
    const { system } = await chat(ANXIETY_HE);
    expect(system).toContain('THIS TURN — pressure family (ADR-0012, mandatory)');
  }, 30_000);

  it('adds the worked-solution turn instruction only when the learner asks for a worked solution', async () => {
    const worked = await chat('Please show me a full worked solution of the derivative of x^2 step by step');
    expect(worked.system).toContain('THIS TURN — worked solution / deepen (mandatory)');
    st.systems = [];
    const learn = await chat('What is the derivative of sin(x)?');
    expect(learn.system).not.toContain('THIS TURN — worked solution / deepen (mandatory)');
  }, 30_000);
});
