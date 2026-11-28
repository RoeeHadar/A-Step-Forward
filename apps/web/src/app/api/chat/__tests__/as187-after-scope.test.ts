/**
 * AS-187: POST /api/chat must register `after()` inside the request scope. Next 15 throws
 * "`after` was called outside a request scope" when it is called from ReadableStream.pull(),
 * which runs after the handler has returned. In the live keyless crawl that broke every
 * ordinary tutor turn: the reply was followed by a second fallback, the stream errored
 * (ERR_INCOMPLETE_CHUNKED_ENCODING) and the assistant turn was never stored.
 * In-process, fake DB, no network, no LLM.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { getMessages } from '@/i18n/messages';

const st = vi.hoisted(() => ({
  locale: 'he',
  inScope: false,
  outOfScopeCalls: 0,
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
// Strict `after`: like Next 15, it throws when called outside the request scope. The scope is the
// POST handler's own execution; ReadableStream.pull() runs later, while the body is being read.
vi.mock('next/server', () => ({
  after: (fn: () => unknown) => {
    if (!st.inScope) {
      st.outOfScopeCalls += 1;
      throw new Error('`after` was called outside a request scope');
    }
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
      reader.read().catch(() => 'errored' as const),
      new Promise<null>((ok) => {
        timer = setTimeout(() => ok(null), Math.max(0, deadline - Date.now()));
      }),
    ]);
    clearTimeout(timer);
    if (r === 'errored') return { raw, closed: false, errored: true };
    if (!r) {
      await reader.cancel().catch(() => undefined);
      return { raw, closed: false, errored: false };
    }
    if (r.done) return { raw, closed: true, errored: false };
    raw += dec.decode(r.value, { stream: true });
  }
}

describe('/api/chat registers after() inside the request scope (AS-187)', () => {
  let POST: (r: Request) => Promise<Response>;
  beforeAll(async () => {
    for (const k of ['DATABASE_URL', 'POSTGRES_URL', 'GROQ_API_KEY', 'LLM_API_KEY'])
      delete process.env[k];
    globalThis.fetch = (async () => {
      throw new Error('network disabled in test');
    }) as typeof fetch;
    POST = (await import('@/app/api/chat/route')).POST;
  }, 60_000);

  const ask = async (locale: 'he' | 'en', sessionId: string) => {
    st.locale = locale;
    st.outOfScopeCalls = 0;
    st.recordChatTurn.length = 0;
    st.inScope = true;
    let res: Response;
    try {
      res = await POST(
        new Request('http://test.local/api/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            messages: [{ role: 'user', content: 'Explain the chain rule' }],
            agent: 'tutor',
            sessionId,
          }),
        }),
      );
    } finally {
      st.inScope = false;
    }
    expect(res.status).toBe(200);
    const { raw, closed, errored } = await readWithTimeout(res, 5000);
    await Promise.all(st.afterJobs.splice(0));
    for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok));
    const text = raw
      .split('\n')
      .filter((l) => l.startsWith('0:'))
      .map((l) => JSON.parse(l.slice(2)) as string)
      .join('');
    return { text, closed, errored };
  };

  for (const locale of ['he', 'en'] as const) {
    it(`${locale}: stream closes cleanly, one reply, assistant turn stored`, async () => {
      const { text, closed, errored } = await ask(locale, `as187-${locale}`);
      expect(st.outOfScopeCalls).toBe(0);
      expect(errored).toBe(false);
      expect(closed).toBe(true);
      const reason = getMessages(locale).apiErrors.aiUnavailable;
      expect(text.split(reason).length - 1).toBe(1);
      const stored = st.recordChatTurn.filter((t) => t.role === 'assistant');
      expect(stored).toHaveLength(1);
      expect((stored[0]?.content ?? '').trim().length).toBeGreaterThan(0);
    }, 30_000);
  }
});
