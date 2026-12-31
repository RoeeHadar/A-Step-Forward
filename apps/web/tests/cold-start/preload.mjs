/**
 * Loaded with `node --import` into the real `next start` process.
 *
 * - Records every JavaScript chunk or JSON string over 5 MB that the process
 *   loads. Only the lesson bundle is that large.
 * - Answers database, sign-in and model calls locally, with the authored
 *   lessons as database rows, so a run needs no secret and no network.
 * - Serves /__probe: CPU used so far, what was loaded, captured model prompts.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import Module from 'node:module';
import { PerformanceObserver } from 'node:perf_hooks';

const BIG = 5_000_000;
const big = [];
const compile = Module.prototype._compile;
Module.prototype._compile = function (content, filename, ...rest) {
  if (content.length > BIG) big.push({ kind: 'chunk', chars: content.length });
  return compile.call(this, content, filename, ...rest);
};
const parse = JSON.parse;
JSON.parse = function (text, ...rest) {
  if (typeof text === 'string' && text.length > BIG) big.push({ kind: 'json', chars: text.length });
  return parse.call(this, text, ...rest);
};

const state = { db: 'same', prompts: [], sql: 0, gcMs: 0 };
new PerformanceObserver((list) => list.getEntries().forEach((e) => { state.gcMs += e.duration; })).observe({ entryTypes: ['gc'] });

// ---- database rows -------------------------------------------------------
// COLD_START_ROWS holds one file per lesson, so faking the database never
// loads a large file itself.
const uuid = (text) => {
  const h = createHash('md5').update(text).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
};
const lessonIdByUuid = new Map();
function lessonRow(conceptId) {
  if (state.db === 'missing' || !/^[\w-]+$/.test(conceptId)) return null;
  let entry;
  try {
    entry = parse(fs.readFileSync(`${process.env.COLD_START_ROWS}/${conceptId}.json`, 'utf8'));
  } catch {
    return null;
  }
  const lesson = { ...entry.lesson, id: uuid(conceptId) };
  // The column is TEXT; the bundle has numbers and booleans in it for some questions.
  for (const q of entry.questions) if (q.correct_answer != null) q.correct_answer = String(q.correct_answer);
  lessonIdByUuid.set(lesson.id, conceptId);
  if (state.db === 'edited') {
    // One changed word at the end of the last question: the comparison must notice.
    const questions = entry.questions.map((q, i) => (i === entry.questions.length - 1 ? { ...q, stem_en: `${q.stem_en} edited`, stem_he: `${q.stem_he} edited` } : q));
    return { lesson, questions };
  }
  if (state.db === 'thin') {
    lesson.sections = lesson.sections.slice(0, 1);
    lesson.agent_hints = {};
  }
  return { lesson, questions: entry.questions };
}
const pgArray = (value) =>
  Array.isArray(value) ? value : String(value).replace(/^\{|\}$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')).filter(Boolean);

function selectRows(query, params) {
  if (state.db === 'down') throw new Error('database down');
  if (/SELECT pw\.concepts/.test(query)) return [{ concepts: ['logarithms', 'derivatives_rules'], week_number: 1 }];
  if (/FROM lesson_questions q\s+JOIN lessons l/.test(query)) {
    return pgArray(params[0]).flatMap((id) => (lessonRow(id)?.questions ?? [])
      .filter((q) => q.kind === 'open' || q.kind === 'derivation')
      .map((q) => ({ ...q, concept_id: id })));
  }
  if (/\bFROM lesson_questions\b/.test(query) && /WHERE lesson_id =/.test(query)) {
    const row = lessonRow(lessonIdByUuid.get(params[0]) ?? '');
    return (row?.questions ?? []).map((q, i) => ({ ...q, id: uuid(`${params[0]}${i}`), lesson_id: params[0] }));
  }
  if (/\bFROM lessons\b/.test(query)) {
    const ids = /ANY\(/.test(query) ? pgArray(params[0]) : [params[0]];
    return ids.map((id) => lessonRow(id)?.lesson).filter(Boolean);
  }
  // Asked for by way-back.mjs: a learner who has finished signing up.
  if (state.db === 'learner' && /\bFROM (app_users|learner_profiles)\b/.test(query)) return [LEARNER];
  return [];
}
const LEARNER = {
  clerk_user_id: 'user_test', learner_id: 'user_test', role: 'learner', username: 'test', real_name: 'Test',
  profile_complete: true, points_group: '5pt', goal: '', subjects: [],
};
function neonResult({ query, params = [] }) {
  state.sql += 1;
  const rows = selectRows(query, params);
  const select = /SELECT([\s\S]*?)\bFROM\b/.exec(query)?.[1] ?? '';
  const columns = rows.length
    ? select
        .replace(/COALESCE\([^)]*\)/g, 'x')
        .split(',')
        .map((c) => c.trim().split(/\s+AS\s+/i).pop().replace(/::\w+(\[\])?$/, '').replace(/^\w+\./, ''))
    : [];
  return {
    command: 'SELECT',
    rowCount: rows.length,
    rowAsArray: true,
    // 23 = int4, 25 = text, 3802 = jsonb (used for arrays too: the driver just parses JSON)
    fields: columns.map((name) => {
      const v = rows.map((r) => r[name]).find((x) => x != null);
      return { name, dataTypeID: typeof v === 'number' ? 23 : typeof v === 'object' ? 3802 : 25 };
    }),
    rows: rows.map((r) =>
      columns.map((name) => {
        const v = r[name];
        if (v == null) return null;
        return typeof v === 'object' ? JSON.stringify(v) : String(v);
      }),
    ),
  };
}

// ---- outgoing calls ------------------------------------------------------
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : (input.url ?? String(input));
  const body = init?.body ?? (typeof input === 'object' && input.text ? await input.text() : '');
  if (url.endsWith('/sql')) {
    const req = parse(String(body));
    // A weekly test that takes long to prepare (weekly-test.mjs).
    if (/SELECT pw\.concepts/.test(req.query ?? '')) await new Promise((done) => setTimeout(done, 4000));
    try {
      return json(req.queries ? { results: req.queries.map(neonResult) } : neonResult(req));
    } catch (err) {
      return json({ message: String(err.message) }, 500);
    }
  }
  if (url.includes('/v1/users/')) {
    return json({
      object: 'user', id: 'user_test', first_name: 'Test', public_metadata: {},
      email_addresses: [], phone_numbers: [], web3_wallets: [], external_accounts: [],
    });
  }
  if (url.endsWith('/chat/completions')) {
    const req = parse(String(body));
    state.prompts.push(req.messages);
    if (!req.stream) return json({ choices: [{ message: { role: 'assistant', content: '{}' } }] });
    const chunk = { choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' } }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
  }
  return json({ error: 'not available in this test' }, 503);
};

// ---- probe ---------------------------------------------------------------
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, req, res) {
  // Sign-in checks run in Next's middleware sandbox, which has its own fetch,
  // so CLERK_API_URL points at this server and the public key is served here.
  if (event === 'request' && req.url.startsWith('/v1/jwks')) {
    res.setHeader('content-type', 'application/json');
    res.end(`{"keys":[${process.env.COLD_START_JWK}]}`);
    return true;
  }
  if (event !== 'request' || !req.url.startsWith('/__probe')) return emit.apply(this, arguments);
  const db = new URL(req.url, 'http://x').searchParams.get('db');
  if (db) state.db = db;
  const { user, system } = process.cpuUsage();
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ cpuMs: (user + system) / 1000, gcMs: state.gcMs, heapMb: process.memoryUsage().heapUsed / 1e6, big, sql: state.sql, prompts: state.prompts.splice(0) }));
  return true;
};
