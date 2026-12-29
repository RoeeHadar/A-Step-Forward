import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/** Runs the shell step of cron-grade-attempts.yml itself against a local server. */
const file = path.resolve(__dirname, '../../../../../../../.github/workflows/cron-grade-attempts.yml');

function step(): string {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const at = lines.findIndex((l) => /^\s+run: \|$/.test(l));
  if (at < 0) throw new Error('no run step found');
  const indent = lines[at]!.search(/\S/) + 2;
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() && l.search(/\S/) < indent) break;
    body.push(l.slice(indent));
  }
  return body.join('\n');
}

let server: http.Server | undefined;
afterEach(() => server?.close());

async function run(status: number, body: string, env: Record<string, string> = {}) {
  const seen: Array<{ method?: string; url?: string; key?: string | string[] }> = [];
  server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, key: req.headers['x-cron-secret'] });
    res.writeHead(status, status === 307 ? { location: '/sign-in' } : {}).end(body);
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  // GitHub runs a `run:` step with `bash -e` when no shell is named.
  const child = spawn('bash', ['-e', '-c', step()], {
    env: {
      NODE_ENV: 'test', PATH: process.env.PATH ?? '', NO_PROXY: '*',
      BASE_URL: `http://127.0.0.1:${port}`, CRON_SECRET: 'k3y-value', LIMIT: '8', ...env,
    },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const code = await new Promise<number | null>((r) => child.on('close', r));
  return { code, out, seen };
}

describe('grading workflow step', () => {
  it('passes on 200, sends the key once and shows the counts', async () => {
    const r = await run(200, '{"ok":true,"scanned":0}');
    expect(r.code).toBe(0);
    expect(r.seen).toEqual([
      { method: 'POST', url: '/api/cron/grade-attempts?limit=8', key: 'k3y-value' },
    ]);
    expect(r.out).toContain('"scanned":0');
    expect(r.out).not.toContain('k3y-value');
  });

  it('fails on 401 and names the key as the cause', async () => {
    const r = await run(401, 'Unauthorized');
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('::error::');
    expect(r.out).toContain('CRON_SECRET');
  });

  it.each([307, 500, 503, 504])('fails on %i', async (status) => {
    const r = await run(status, 'x');
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`HTTP ${status}`);
  });

  it.each(['BASE_URL', 'CRON_SECRET'])('fails when %s is missing', async (name) => {
    const r = await run(200, '{}', { [name]: '' });
    expect(r.code).not.toBe(0);
    expect(r.seen).toEqual([]);
  });

  it('fails when the site cannot be reached', async () => {
    const r = await run(200, '{}', { BASE_URL: 'http://127.0.0.1:1' });
    expect(r.code).not.toBe(0);
  });
});
