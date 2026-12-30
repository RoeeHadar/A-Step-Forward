/** Test-only: an in-process Postgres (PGlite) that answers the Neon HTTP driver. */
import { execFile } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PGlite, Results } from '@electric-sql/pglite';

const ROOT = path.resolve(__dirname, '../../../..');
export const TEST_URL = 'postgresql://user:pass@ep.test-db.invalid/db';

type Query = { query: string; params?: unknown[] };
const asText = (v: string) => v;
const parsers = new Proxy({}, { get: () => asText, has: () => true }) as Record<
  number,
  typeof asText
>;
const answer = (r: Results<unknown>) => ({
  command: '',
  rowCount: r.affectedRows ?? r.rows.length,
  rows: r.rows,
  fields: r.fields,
});

export interface NeonTestServer {
  endpoint: string;
  /** Stands in for the global fetch: every call goes to the test database. */
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  close: () => void;
}

/** Speaks the Neon HTTP protocol: one query, or a list that runs as one transaction. */
export async function serveAsNeon(db: PGlite): Promise<NeonTestServer> {
  const serve = async (body: Query & { queries?: Query[] }) => {
    const options = { rowMode: 'array', parsers } as const;
    if (!body.queries) return answer(await db.query(body.query, body.params, options));
    return db.transaction(async (tx) => {
      const results = [];
      for (const q of body.queries!) results.push(answer(await tx.query(q.query, q.params, options)));
      return { results };
    });
  };
  const server = http.createServer((req, res) => {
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
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const realFetch = globalThis.fetch;
  return {
    endpoint,
    fetch: (_url, init) => realFetch(endpoint, init),
    close: () => void server.close(),
  };
}

/** Run one of the repo's scripts/ against the test database, with the network off. */
export async function runRepoScript(endpoint: string, name: string, ...args: string[]) {
  const redirect = path.join(ROOT, 'apps/web/src/test-utils/redirect-neon.mjs');
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--import', redirect, `scripts/${name}`, ...args],
      { cwd: ROOT, env: { ...process.env, DATABASE_URL: TEST_URL, TEST_DB_ENDPOINT: endpoint } },
    );
    return { ok: true, out: stdout };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, out: `${e.stdout}${e.stderr}` };
  }
}
