/**
 * AS-157: the persona editor's save / rebuild / reset error display. Every failure must render learner
 * copy (i18n `apiErrors` for a known code, else the screen's localized fallback): never the raw body,
 * an HTML error page, a stack, a server code or a browser network message.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/i18n/messages';
import {
  rebuildPersona,
  rebuildSkippedText,
  resetLearningData,
  savePersonaText,
} from './persona-actions';

const he = getMessages('he').apiErrors;
const en = getMessages('en').apiErrors;
const FB = 'FALLBACK-COPY';

const HTML_500 =
  '<!DOCTYPE html><html><body><h1>500</h1><pre>error: relation "learner_personas" does not exist\n' +
  '    at setLearnerPersona (/var/task/.next/server/chunks/neon-db.js:1:2)</pre></body></html>';
const VERCEL_504 =
  'An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT\n\nfra1::abcd-1234';

type Reply = { status: number; body: string; json?: boolean } | Error;
function stubFetch(...replies: Reply[]) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      const r = replies.shift();
      if (!r) throw new Error('unexpected fetch');
      if (r instanceof Error) throw r;
      return new Response(r.body, {
        status: r.status,
        headers: { 'Content-Type': r.json ? 'application/json' : 'text/html' },
      });
    }),
  );
  return calls;
}
const j = (status: number, o: unknown): Reply => ({ status, body: JSON.stringify(o), json: true });
const RAW =
  /<|relation|does not exist|at \w+ \(|FUNCTION_INVOCATION|fra1|Failed to fetch|Unauthorized|_|\{/;

afterEach(() => vi.unstubAllGlobals());

describe('AS-157 persona save error display', () => {
  it.each([
    ['500 HTML error page with DB text + stack', { status: 500, body: HTML_500 } as Reply, FB],
    ['401 plain-text Unauthorized', { status: 401, body: 'Unauthorized' } as Reply, FB],
    ['503 db_unavailable', j(503, { error: 'db_unavailable' }), he.serviceUnavailable],
    ['400 text required (unknown code)', j(400, { error: 'text required' }), FB],
    ['network error', new TypeError('Failed to fetch'), FB],
  ])('%s -> learner copy, never the raw body', async (_n, reply, want) => {
    const calls = stubFetch(reply);
    const r = await savePersonaText('he', 'x', FB);
    expect(calls).toEqual(['/api/agent-memory/persona']);
    expect(r).toEqual({ ok: false, msg: want });
    if (!r.ok) expect(r.msg).not.toMatch(RAW);
  });

  it('ok -> ok', async () => {
    stubFetch(j(200, { ok: true }));
    expect(await savePersonaText('he', 'x', FB)).toEqual({ ok: true });
  });
});

describe('AS-157 persona rebuild error display', () => {
  it.each([
    [
      '500 consolidation_failed (he)',
      'he',
      j(500, { error: 'consolidation_failed' }),
      he.rebuildFailed,
    ],
    [
      '500 consolidation_failed (en)',
      'en',
      j(500, { error: 'consolidation_failed' }),
      en.rebuildFailed,
    ],
    ['503 llm_misconfigured', 'he', j(503, { error: 'llm_misconfigured' }), he.rebuildUnavailable],
    [
      // AS-159 (AS-158 Reviewer Info 3): the rebuild keeps its own sentence for the generic 503
      '503 service_unavailable (AS-158)',
      'he',
      j(503, { error: 'service_unavailable' }),
      he.rebuildUnavailable,
    ],
    ['504 platform timeout page', 'he', { status: 504, body: VERCEL_504 } as Reply, FB],
    ['500 HTML error page', 'en', { status: 500, body: HTML_500 } as Reply, FB],
    ['network error', 'he', new TypeError('Failed to fetch'), FB],
  ] as const)('%s -> learner copy', async (_n, locale, reply, want) => {
    stubFetch(reply);
    const r = await rebuildPersona(locale, FB);
    expect(r).toEqual({ ok: false, msg: want });
    if (!r.ok) expect(r.msg).not.toMatch(RAW);
  });

  it('a success body that is not JSON -> fallback, not a SyntaxError message', async () => {
    stubFetch({ status: 200, body: '<html>proxy</html>' });
    expect(await rebuildPersona('he', FB)).toEqual({ ok: false, msg: FB });
  });

  it('ok -> result + refreshed persona text', async () => {
    const res = { ran: true, notes_considered: 3, notes_archived: 2 };
    stubFetch(j(200, res), j(200, { text: 'T', updated_at: 'U' }));
    expect(await rebuildPersona('he', FB)).toEqual({
      ok: true,
      result: res,
      text: 'T',
      updatedAt: 'U',
    });
  });

  it.each([
    ['notes_below_threshold (2 < 5)', he.rebuildTooFewNotes],
    ['consolidation_in_progress', he.rebuildBusy],
    ['llm_unavailable_or_parse_failed', he.rebuildUnavailable],
    ['db_unavailable', he.serviceUnavailable],
    ['some_new_reason', FB],
    [undefined, FB],
    ['constructor', FB],
  ])('skip reason %s -> copy, never the code', (reason, want) => {
    const s = rebuildSkippedText('he', reason, FB);
    expect(s).toBe(want);
    expect(s).not.toMatch(/_|\(\d/);
  });
});

describe('AS-157 persona reset error display', () => {
  it.each([
    ['reset_failed', j(500, { error: 'reset_failed', request_id: 'r1' }), he.resetFailed],
    ['HTML page', { status: 502, body: HTML_500 } as Reply, FB],
    ['network', new TypeError('Failed to fetch'), FB],
  ])('%s -> learner copy', async (_n, reply, want) => {
    stubFetch(reply);
    expect(await resetLearningData('he', FB)).toEqual({ ok: false, msg: want });
  });
});
