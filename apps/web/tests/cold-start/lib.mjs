import { spawn } from 'node:child_process';
import { generateKeyPairSync, createSign } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

/** A signed-in session token; preload.mjs serves the matching public key. */
export function sessionToken() {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: 'https://clerk.example.com', sub: 'user_test', sid: 'sess_test', iat: now - 60, nbf: now - 60, exp: now + 7200 };
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT', kid: 'test' })}.${b64(claims)}`;
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(privateKey, 'base64url')}`;
}

export const PUBLISHABLE_KEY = `pk_live_${Buffer.from('clerk.example.com$').toString('base64')}`;
export const testEnv = {
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
  CLERK_SECRET_KEY: 'sk_live_test',
  COLD_START_JWK: JSON.stringify({ ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' }),
  DATABASE_URL: 'postgresql://u:p@ep-test.us-east-2.aws.neon.tech/db',
  LLM_BASE_URL: 'https://llm.example.com/v1',
  LLM_API_KEY: 'test',
  CRON_SECRET: 'expected-key',
  NEXT_TELEMETRY_DISABLED: '1',
  NODE_ENV: 'production',
};

/** One file per authored lesson, used as database rows. */
export function writeRows(webDir) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-rows-'));
  const bundle = JSON.parse(fs.readFileSync(path.join(webDir, 'src/lib/lessons-bundle.generated.json'), 'utf8'));
  for (const [id, entry] of Object.entries(bundle)) fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(entry));
  return { dir, ids: Object.keys(bundle) };
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().on('error', reject).listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
// A script that crashes must not leave its servers running for the next one.
const running = new Set();
process.on('exit', () => running.forEach((child) => child.kill('SIGKILL')));

export async function startServer(webDir, rowsDir) {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    ['--import', path.join(here, 'preload.mjs'), 'node_modules/next/dist/bin/next', 'start', '-p', String(port)],
    { cwd: webDir, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...testEnv, CLERK_API_URL: `http://localhost:${port}`, COLD_START_ROWS: rowsDir } },
  );
  running.add(child);
  child.on('exit', () => running.delete(child));
  let log = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${log}`)), 60_000);
    const onData = (d) => {
      log += d;
      if (log.includes('Ready in')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`server exited ${code}:\n${log}`)));
  });
  const base = `http://localhost:${port}`;
  return {
    base,
    log: () => log,
    probe: async (query = '') => (await fetch(`${base}/__probe${query}`)).json(),
    stop: () => new Promise((resolve) => { child.on('exit', resolve); child.kill('SIGKILL'); }),
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const signedIn = () => ({ authorization: `Bearer ${sessionToken()}` });
const post = (body) => ({ method: 'POST', body: JSON.stringify(body), headers: { ...signedIn(), 'content-type': 'application/json' } });
// A university topic from the knowledge graph, so the quiz prompt names it. School lessons get
// rewritten, and then their text is meant to differ.
const CONCEPT = 'integrals_techniques';

/**
 * Real requests, each sent to a freshly started server.
 * `bundle`: whether loading the lesson bundle is expected with the fix.
 */
export const SCENARIOS = [
  { name: 'health check (control)', path: '/api/health', status: 200, bundle: false },
  { name: 'grading job, rejected key', path: '/api/cron/grade-attempts?limit=8', init: () => ({ method: 'POST', headers: { 'x-cron-secret': 'wrong' } }), status: 401, bundle: false },
  { name: 'subject page', path: '/learn/calculus_1', status: 200, bundle: false },
  { name: 'lesson page, lesson in database', path: `/learn/calculus_1/concept/${CONCEPT}`, status: 200, bundle: false },
  { name: 'advance request from a lesson card', path: `/learn/calculus_1/concept/${CONCEPT}`, init: () => ({ headers: { rsc: '1', 'next-router-prefetch': '1' } }), status: 200, bundle: false },
  { name: 'lesson page, thinner lesson in database', path: `/learn/calculus_1/concept/${CONCEPT}`, db: 'thin', status: 200, bundle: true },
  { name: 'notifications poll', path: '/api/notifications', init: () => ({ headers: signedIn() }), status: 200, bundle: false },
  { name: 'custom quiz', path: '/api/quiz/custom', init: () => post({ time_limit_min: 20, topics: [CONCEPT] }), status: 503, bundle: false },
  { name: 'tutor chat', path: '/api/chat', init: () => post({ agent: 'tutor', messages: [{ role: 'user', content: 'Explain the chain rule for derivatives' }] }), status: 200, bundle: false },
];

/** Starts a server, sends one request, returns CPU used by it and what it loaded. */
export async function coldRequest(webDir, rowsDir, scenario) {
  const server = await startServer(webDir, rowsDir);
  try {
    const before = await server.probe(`?db=${scenario.db ?? 'same'}`);
    if (before.big.length) throw new Error('lesson bundle was loaded before any request');
    const res = await fetch(server.base + scenario.path, { redirect: 'manual', ...scenario.init?.() });
    const body = await res.text();
    await sleep(150);
    const after = await server.probe();
    return { status: res.status, auth: res.headers.get('x-clerk-auth-message') ?? res.headers.get('x-clerk-auth-reason'), body, cpuMs: after.cpuMs - before.cpuMs, bundle: after.big.length > 0, big: after.big, prompts: after.prompts, log: server.log() };
  } finally {
    await server.stop();
  }
}
