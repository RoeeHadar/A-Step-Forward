/**
 * AS-159 r2 (Coordinator): the 'AI not configured' learner copy on the path that runs live.
 * With no LLM configured, POST /api/chat streams buildChatFailureMessage (route.ts), whose reason
 * line must be apiErrors.aiUnavailable (HE and EN) with the plural HE action, never the server state.
 * In-process, fake DB, no network.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { getMessages } from '@/i18n/messages';

const st = vi.hoisted(() => ({
  locale: 'he',
  afterJobs: [] as Promise<unknown>[],
  recordChatTurn: [] as Array<{ role: string; content: string }>,
  appendAgentNote: [] as Array<{ kind: string; content: string }>,
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'as33-user', sessionClaims: { metadata: { age: 17 } } }),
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
          : r;
      } catch {
        return empty(k);
      }
    };
  }
  out.recordChatTurn = async (_l: string, _a: string, role: string, content: string) => {
    st.recordChatTurn.push({ role, content });
  };
  out.appendAgentNote = async (_l: string, _a: string, note: { kind: string; content: string }) => {
    st.appendAgentNote.push(note);
    return 'note-1';
  };
  return out;
});
vi.mock('@/lib/rag-retrieve', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  retrieveChunks: async () => [],
}));
vi.mock('@/lib/llm-provider', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  llmConfigured: () => false,
  toolCallingAvailable: () => false,
  llmStream: async function* () {
    yield 'SHOULD_NOT_STREAM';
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
    clearTimeout(timer);
    if (!r) {
      await reader.cancel().catch(() => undefined);
      return { raw, closed: false };
    }
    if (r.done) return { raw, closed: true };
    raw += dec.decode(r.value, { stream: true });
  }
}

describe('/api/chat with no LLM configured (AS-159 r2)', () => {
  let POST: (r: Request) => Promise<Response>;
  beforeAll(async () => {
    for (const k of ['DATABASE_URL', 'POSTGRES_URL', 'GROQ_API_KEY', 'LLM_API_KEY'])
      delete process.env[k];
    globalThis.fetch = (async () => {
      throw new Error('network disabled in test');
    }) as typeof fetch;
    POST = (await import('@/app/api/chat/route')).POST;
  }, 60_000);

  const ask = async () => {
    const res = await POST(
      new Request('http://test.local/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'Explain the chain rule' }],
          agent: 'tutor',
          sessionId: 'as159-s1',
        }),
      }),
    );
    expect(res.status).toBe(200);
    const { raw, closed } = await readWithTimeout(res, 5000);
    expect(closed).toBe(true);
    return raw
      .split('\n')
      .filter((l) => l.startsWith('0:'))
      .map((l) => JSON.parse(l.slice(2)) as string)
      .join('');
  };

  it('he: friendly aiUnavailable reason and plural action, no server state', async () => {
    st.locale = 'he';
    const text = await ask();
    expect(text).toContain(`**מה קרה:** ${getMessages('he').apiErrors.aiUnavailable}`);
    expect(text).toContain('**מה לעשות:** נסו שוב בעוד דקה, או עיינו ב-**/learn**.');
    expect(text).toContain('שאלתם:');
    expect(text).not.toMatch(/configured|SHOULD_NOT_STREAM|נסה|שאלת:/);
  }, 30_000);

  it('en: friendly aiUnavailable reason, no server state', async () => {
    st.locale = 'en';
    const text = await ask();
    expect(text).toContain(`**What happened:** ${getMessages('en').apiErrors.aiUnavailable}`);
    expect(text).not.toMatch(/configured|SHOULD_NOT_STREAM/);
  }, 30_000);
});
