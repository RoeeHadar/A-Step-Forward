/**
 * AS-158: forced errors on routes that had no try/catch around DB calls (persona, dashboard) and on bodies
 * that named env vars / config (onboarding + dashboard 503). Every answer must be a generic error plus a
 * request id (body + x-request-id), with the detail only in the server log under that id. No DB, no
 * network: DB modules are mocked to throw a Postgres-shaped error; env values are placeholders.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = { dbConfigured: true };
  const pgError = () =>
    Object.assign(new Error('column "updated_at" of relation "learner_personas" does not exist'), {
      code: '42703',
      detail: 'Failing row contains (u1).',
      table: 'learner_personas',
    });
  const boom = async () => {
    throw pgError();
  };
  return { state, boom };
});

vi.mock('server-only', () => ({}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'u1' }) }));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  getAuthContext: async () => ({ userId: 'u1', learnerId: 'u1', role: 'learner' }),
}));
vi.mock('@/lib/neon-db', async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(orig)) out[k] = typeof v === 'function' ? vi.fn(h.boom) : v;
  return {
    ...out,
    NeonQueryFailedError: orig.NeonQueryFailedError,
    get dbConfigured() {
      return h.state.dbConfigured;
    },
  };
});
vi.mock('@/lib/onboarding-plan-bootstrap', async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(orig)) out[k] = typeof v === 'function' ? vi.fn(h.boom) : v;
  return out;
});

import * as persona from '../agent-memory/persona/route';
import * as dashboard from '../dashboard/route';
import * as onboarding from '../onboarding/submit/route';

const LEAK =
  /relation|column|learner_personas|updated_at|42703|failing row|DATABASE_URL|POSTGRES|NEO4J|_API_KEY|Vercel|configur|\n\s+at |\.ts:\d/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ENV = { ...process.env };
let logged: string[] = [];

beforeEach(() => {
  process.env.DATABASE_URL = 'postgresql://placeholder:placeholder@placeholder.invalid/db'; // placeholder only
  h.state.dbConfigured = true;
  logged = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    logged.push(String(chunk));
    return true;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...ENV };
});

const req = (p: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') =>
  new Request(`http://localhost${p}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** Generic body + request id (body and header) + detail only in the server log under that id. */
async function expectGeneric(res: Response, status: number, error: string, logDetail: RegExp) {
  const text = await res.text();
  expect(res.status, `body: ${text}`).toBe(status);
  expect(text, `body: ${text}`).not.toMatch(LEAK);
  const body = JSON.parse(text) as Record<string, unknown>;
  expect(Object.keys(body).sort(), `body: ${text}`).toEqual(['error', 'request_id']);
  expect(body.error).toBe(error);
  expect(body.request_id).toMatch(UUID);
  expect(res.headers.get('x-request-id')).toBe(body.request_id);
  const line = logged.find((l) => l.includes(String(body.request_id)));
  expect(line, 'server log line with the request id').toBeTruthy();
  expect(line).toMatch(logDetail);
}

describe('AS-158 persona route: DB throw -> generic 500, not the framework error page', () => {
  it.each([
    ['POST', () => persona.POST(req('/api/agent-memory/persona', { text: 'x' }))],
    ['GET', () => persona.GET()],
    [
      'PATCH',
      () => persona.PATCH(req('/api/agent-memory/persona', { section: 's', line: 'l' }, 'PATCH')),
    ],
  ])('%s', async (_m, call) => {
    await expectGeneric(await call(), 500, 'Internal error', /relation \\"learner_personas\\"/);
  });
});

describe('AS-158 dashboard: unguarded DB throw and config 503', () => {
  it('a throw outside the route try -> generic 500', async () => {
    const auth = await import('@/lib/auth');
    vi.spyOn(auth, 'getAuthContext').mockRejectedValueOnce(
      Object.assign(new Error('relation "app_users" does not exist'), { code: '42P01' }),
    );
    await expectGeneric(await dashboard.GET(), 500, 'Internal error', /app_users/);
  });
  it('DB not configured -> 503 service_unavailable, no env name in the body', async () => {
    h.state.dbConfigured = false;
    await expectGeneric(
      await dashboard.GET(),
      503,
      'service_unavailable',
      /DATABASE_URL not configured/,
    );
  });
});

describe('AS-158 onboarding submit', () => {
  const answers = { goals: ['bagrut'], grade: '11', subjects: ['math'] };
  it('no DATABASE_URL -> 503 service_unavailable, body names no env var', async () => {
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    await expectGeneric(
      await onboarding.POST(req('/api/onboarding/submit', answers)),
      503,
      'service_unavailable',
      /DATABASE_URL not configured/,
    );
  });
  it('DB throw (throwing bootstrap mock) -> generic 500', async () => {
    const res = await onboarding.POST(req('/api/onboarding/submit', answers));
    const text = await res.clone().text();
    expect(text, `body: ${text}`).not.toMatch(LEAK);
    expect(res.status, `body: ${text}`).toBeGreaterThanOrEqual(400);
    const body = JSON.parse(text) as { request_id?: string };
    if (res.status >= 500) expect(body.request_id).toMatch(UUID);
  });
});

describe('AS-158 withRouteErrorGuard', () => {
  it('turns any throw into the generic 500 and rethrows Next.js redirects', async () => {
    const { withRouteErrorGuard } = await import('@/lib/api-error');
    const guarded = withRouteErrorGuard('[test] GET failed', async () => {
      throw new Error('SELECT * FROM secrets WHERE key = $1');
    });
    await expectGeneric(await guarded(), 500, 'Internal error', /SELECT \* FROM secrets/);
    // AS-159 (AS-158 Reviewer): every guarded failure gets its own request_id (kills a constant id)
    const ids = await Promise.all(
      [guarded(), guarded()].map(
        async (r) => ((await (await r).json()) as { request_id: string }).request_id,
      ),
    );
    expect(ids[0]).toMatch(UUID);
    expect(ids[1]).toMatch(UUID);
    expect(ids[0]).not.toBe(ids[1]);
    const { redirect } = await import('next/navigation');
    const redirecting = withRouteErrorGuard('[test] GET failed', async () => redirect('/x'));
    await expect(redirecting()).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT/),
    });
  });
});

describe('AS-158 static: every API route handler is guarded and no body names config', () => {
  const API = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const routes: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = path.join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f === 'route.ts') routes.push(p);
    }
  };
  walk(API);
  it('found the route files', () => expect(routes.length).toBeGreaterThan(60));
  it.each(routes.map((r) => [path.relative(API, r)]))('%s', (rel) => {
    const s = readFileSync(path.join(API, rel), 'utf8');
    expect(s).not.toMatch(/^export\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/m);
    for (const m of s.matchAll(/^export const (GET|POST|PUT|PATCH|DELETE) = (\w+)/gm)) {
      expect(m[2], `${m[1]} wrapped`).toBe('withRouteErrorGuard');
    }
    const bodies = [
      ...s.matchAll(
        /(?:Response\.json|NextResponse\.json|new Response|new NextResponse)\s*\(([^;]*)/g,
      ),
    ]
      .map((m) => m[1])
      .join('\n');
    expect(bodies).not.toMatch(
      /\b(?:[A-Z][A-Z0-9]*_)+(?:URL|URI|KEY|SECRET|TOKEN|ID|HOST|PASSWORD|DSN)\b|NEO4J_|in Vercel|not configured|misconfigured/,
    );
  });
});
