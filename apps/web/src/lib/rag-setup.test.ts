/**
 * The tutor's lesson search against a real (in-process) Postgres that starts out
 * in the shape the live database had on Dec 30, 2026: kg_chunks from migration
 * 0006, with rows and no lang column. The real scripts set it up and the real
 * retrieveChunks() searches it. Only the network is replaced.
 */
import { execFile } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { PGlite, type Results } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const ROOT = path.resolve(__dirname, '../../../..');
const REDIRECT = path.join(ROOT, 'apps/web/src/test-utils/redirect-neon.mjs');
const TEST_URL = 'postgresql://user:pass@ep.test-db.invalid/db';
const OLD_TABLE = `
  CREATE TABLE kg_chunks (
    id VARCHAR(128) PRIMARY KEY, document_id VARCHAR(128) NOT NULL, ordinal INTEGER NOT NULL,
    text TEXT NOT NULL, heading VARCHAR(512), token_count INTEGER,
    embedding vector(384) NOT NULL, provenance JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE INDEX kg_chunks_document_id_idx ON kg_chunks (document_id);
  CREATE INDEX kg_chunks_embedding_hnsw_idx ON kg_chunks USING hnsw (embedding vector_cosine_ops);
  INSERT INTO kg_chunks (id, document_id, ordinal, text, embedding)
  SELECT 'book:' || g, 'book', g, 'old text ' || g, array_fill(0.1, ARRAY[384])::vector
  FROM generate_series(1, 3) g;`;

const db = new PGlite({ extensions: { vector, pg_trgm } });
let server: http.Server;
let endpoint = '';
const logged: string[] = [];

type Query = { query: string; params?: unknown[] };
const asText = (v: string) => v;
const parsers = new Proxy({}, { get: () => asText, has: () => true }) as Record<number, typeof asText>;
const answer = (r: Results<unknown>) => ({
  command: '',
  rowCount: r.affectedRows ?? r.rows.length,
  rows: r.rows,
  fields: r.fields,
});
/** Speaks the Neon HTTP protocol: one query, or a list that runs as one transaction. */
async function serve(body: Query & { queries?: Query[] }) {
  const options = { rowMode: 'array', parsers } as const;
  if (!body.queries) return answer(await db.query(body.query, body.params, options));
  return db.transaction(async (tx) => {
    const results = [];
    for (const q of body.queries!) results.push(answer(await tx.query(q.query, q.params, options)));
    return { results };
  });
}

async function script(name: string, ...args: string[]) {
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--import', REDIRECT, `scripts/${name}`, ...args],
      { cwd: ROOT, env: { ...process.env, DATABASE_URL: TEST_URL, TEST_DB_ENDPOINT: endpoint } },
    );
    return { ok: true, out: stdout };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, out: `${e.stdout}${e.stderr}` };
  }
}

/** A fresh server instance, as after a deploy: its readiness check starts over. */
async function search(query: string) {
  vi.resetModules();
  const { retrieveChunks } = await import('./rag-retrieve');
  return retrieveChunks({ query, topK: 4 });
}
const count = async (table: string) =>
  (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n;

beforeAll(async () => {
  await db.exec('CREATE EXTENSION vector; CREATE EXTENSION pg_trgm;');
  await db.exec(OLD_TABLE);
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () =>
      serve(JSON.parse(body)).then(
        (out) => res.end(JSON.stringify(out)),
        (err) => {
          res.statusCode = 400;
          res.end(JSON.stringify({ message: err.message, code: err.code }));
        },
      ),
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  vi.stubEnv('DATABASE_URL', TEST_URL);
  vi.stubEnv('NVIDIA_API_KEY', '');
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => realFetch(endpoint, init));
  vi.doMock('@/lib/logger', () => {
    const log = (msg: string, extra?: object) => logged.push(`${msg} ${JSON.stringify(extra ?? {})}`);
    return { logger: { info: log, warn: log, error: log } };
  });
  // Loading this for the first time takes seconds on a busy machine, which is
  // not what the first test measures.
  await import('./rag-retrieve');
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock('@/lib/logger');
  server.close();
  await db.close();
});

describe('lesson search set-up', () => {
  it('starts out failing the way the live site did', async () => {
    expect(await search('How do I integrate by parts?')).toEqual([]);
    expect(logged.join('\n')).toMatch(/column \\?"lang\\?" does not exist/);
  });

  it('preview says what is wrong and changes nothing', async () => {
    const { ok, out } = await script('apply-rag-schema.mjs', '--preview');
    expect(ok).toBe(true);
    expect(out).toContain('kg_chunks: 3 rows from 1 documents');
    expect(out).toContain('no column lang');
    expect(await count('kg_chunks')).toBe(3);
  });

  it('a change outside the dev database needs --force', async () => {
    expect((await script('apply-rag-schema.mjs')).ok).toBe(false);
    expect(await count('kg_chunks')).toBe(3);
  });

  it('set-up keeps the old rows and lessons are found in both languages', async () => {
    const setup = await script('apply-rag-schema.mjs', '--force');
    expect(setup.out).toContain('OK: the table is ready');
    expect(await count('kg_chunks_before_lesson_search')).toBe(3);
    expect(await count('kg_chunks')).toBe(0);

    // The first lessons by file name; enough to search, quick to load.
    const ingest = await script('rag-ingest.mjs', '--force', '--no-embeddings', '--limit', '60');
    expect(ingest.out).toContain('OK — ingestion complete.');

    const en = await search('How do I find the area between two curves?');
    expect(en.map((c) => c.sourceDocId)).toContain('areas_between_curves');
    const he = await search('מהו תנע זוויתי?');
    expect(he.map((c) => c.sourceDocId)).toContain('angular_momentum');
    expect(he.every((c) => /[\u0590-\u05FF]/.test(c.text))).toBe(true);
    // A whole Hebrew sentence with prefixed words: no passage holds every word of it.
    const sentence = await search('איך משתמשים בחוק שימור התנע הזוויתי בסיבוב?');
    expect(sentence[0]?.sourceDocId).toMatch(/^angular_momentum/);
    // Only filler words: nothing to look for, so no passages rather than random ones.
    expect(await search('מה זה? למה לא?')).toEqual([]);
    expect([...en, ...he].every((c) => c.channel === 'lexical')).toBe(true);
  }, 60_000);

  it('running it all again changes nothing', async () => {
    const before = await count('kg_chunks');
    expect((await script('apply-rag-schema.mjs', '--force')).ok).toBe(true);
    const again = await script('rag-ingest.mjs', '--force', '--no-embeddings', '--limit', '60');
    expect(again.out).toContain(`to embed/upsert: 0 (unchanged: ${before})`);
    expect(await count('kg_chunks_before_lesson_search')).toBe(3);
  }, 60_000);

  it('undo puts the old table back, with its rows, column sizes and index names', async () => {
    expect((await script('apply-rag-schema.mjs', '--force', '--undo')).ok).toBe(true);
    const { rows } = await db.query(
      `SELECT count(*)::int AS n, min(vector_dims(embedding)) AS dims FROM kg_chunks`,
    );
    expect(rows).toEqual([{ n: 3, dims: 384 }]);
    const indexes = await db.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`,
    );
    expect(indexes.rows.map((r) => r.indexname)).toEqual([
      'kg_chunks_document_id_idx',
      'kg_chunks_embedding_hnsw_idx',
      'kg_chunks_pkey',
    ]);
    // Nothing left to undo: must refuse, not drop the old table.
    expect((await script('apply-rag-schema.mjs', '--force', '--undo')).ok).toBe(false);
    expect(await count('kg_chunks')).toBe(3);
  });
});
