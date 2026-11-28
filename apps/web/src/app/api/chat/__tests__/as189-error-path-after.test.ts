/**
 * AS-189: when the /api/chat stream's error path itself throws, the deferred finalize handed to the
 * request-scoped after() (AS-187) must still resolve, or the function waits until its timeout.
 * The failure-copy builder is mocked to throw: the no-LLM reply and then the catch path both call it.
 * In-process, fake DB, no network, no LLM.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';

const st = vi.hoisted(() => ({
  locale: 'en',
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
// AS-189: the failure-copy builder itself throws, so the stream's error (catch) path throws too.
vi.mock('@/lib/learner-llm-errors', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  buildChatFailureMessage: () => {
    throw new Error('as189: failure copy unavailable');
  },
}));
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

describe('/api/chat deferred after() resolves when the error path throws (AS-189)', () => {
  let POST: (r: Request) => Promise<Response>;
  beforeAll(async () => {
    for (const k of ['DATABASE_URL', 'POSTGRES_URL', 'GROQ_API_KEY', 'LLM_API_KEY'])
      delete process.env[k];
    globalThis.fetch = (async () => {
      throw new Error('network disabled in test');
    }) as typeof fetch;
    POST = (await import('@/app/api/chat/route')).POST;
  }, 60_000);

  for (const locale of ['en', 'he'] as const) {
    it(`${locale}: stream ends (errored), after() job settles, nothing out of scope`, async () => {
      st.locale = locale;
      st.outOfScopeCalls = 0;
      st.afterJobs.length = 0;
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
              sessionId: `as189-${locale}`,
            }),
          }),
        );
      } finally {
        st.inScope = false;
      }
      expect(res.status).toBe(200);
      const { closed, errored } = await readWithTimeout(res, 5000);
      expect(closed || errored).toBe(true);
      expect(st.outOfScopeCalls).toBe(0);
      expect(st.afterJobs).toHaveLength(1);
      const settled = await Promise.race([
        Promise.all(st.afterJobs).then(() => true),
        new Promise<boolean>((ok) => setTimeout(() => ok(false), 1500)),
      ]);
      expect(settled).toBe(true);
    }, 30_000);
  }
});
