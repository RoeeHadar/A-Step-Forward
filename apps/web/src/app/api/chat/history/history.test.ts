/**
 * Reopening a long chat must show its latest messages. Runs the real history
 * route and the real Neon driver against an in-process Postgres.
 */
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'user_test' }) }));

const db = new PGlite();
const realUrl = process.env.DATABASE_URL;
const asText = (value: string) => value;
const parsers = new Proxy({}, { get: () => asText, has: () => true }) as Record<number, typeof asText>;

beforeAll(async () => {
  await db.exec(`
    CREATE TABLE chat_turns (
      id SERIAL PRIMARY KEY, learner_id TEXT, agent TEXT, session_id TEXT,
      role TEXT, content TEXT, created_at TIMESTAMPTZ);
    INSERT INTO chat_turns (learner_id, agent, session_id, role, content, created_at)
    SELECT learner, 'tutor', session, CASE WHEN n % 2 = 1 THEN 'user' ELSE 'assistant' END,
      session || ' ' || n, TIMESTAMPTZ '2026-01-01' + n * INTERVAL '1 minute'
    FROM generate_series(1, 45) n,
      (VALUES ('user_test', 'long'), ('someone_else', 'long'), ('user_test', 'other')) s (learner, session);`);
  process.env.DATABASE_URL = 'postgresql://user:pass@db.test/asf';
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    const { query, params } = JSON.parse(String(init?.body)) as { query: string; params: unknown[] };
    const result = await db.query(query, params, { rowMode: 'array', parsers });
    return Response.json({ command: 'SELECT', rowCount: result.rows.length, rows: result.rows, fields: result.fields });
  });
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  if (realUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = realUrl;
  await db.close();
});

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `long ${from + i}`);

it.each([
  ['the newest 40 of 45 messages, oldest first', 40, range(6, 45)],
  ['all messages when they fit', 100, range(1, 45)],
])('shows %s', async (_, limit, expected) => {
  const { GET } = await import('./route');
  const res = await GET(new Request(`http://test.local/api/chat/history?agent=tutor&limit=${limit}&session_id=long`));
  const { messages } = (await res.json()) as { messages: Array<{ content: string }> };
  expect(messages.map((m) => m.content)).toEqual(expected);
}, 60_000);
