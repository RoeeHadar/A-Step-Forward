/**
 * AS-184: guard apps/web/src/lib/mock-exams against drifting from scripts/seed_data/mock_exams.
 *
 * scripts/sync-mock-exams.mjs copies every seed *.json verbatim into the web folder, so the two
 * folders must be byte-identical. On a mismatch the failure names the file and, from a parsed-JSON
 * diff, the exam / section / question id and the first differing path.
 *
 * Second check: no mixed-script Hebrew word (Hebrew+Latin or Hebrew+Cyrillic in one token) in any
 * string of either folder, with the AS-177/AS-179 census rule (mixscript177/179): a token is a
 * maximal run of Latin/Cyrillic + Hebrew letters; tokens inside a URL or inside math ($…$, $$…$$,
 * \(…\), \[…\]) are exempt, as are the listed INTENDED tokens (none apply to these files).
 *
 * Folders are overridable (MOCK_EXAMS_WEB_DIR / MOCK_EXAMS_SEED_DIR) so the red case can point
 * at a drifted copy in /tmp; the repo folders are only ever read.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

export function mockExamDirs(env: NodeJS.ProcessEnv = process.env): {
  web: string;
  seed: string;
} {
  return {
    web: env.MOCK_EXAMS_WEB_DIR || path.join(REPO_ROOT, 'apps/web/src/lib/mock-exams'),
    seed: env.MOCK_EXAMS_SEED_DIR || path.join(REPO_ROOT, 'scripts/seed_data/mock_exams'),
  };
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

const jsonFiles = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort()
    : [];

const isObj = (v: Json | undefined): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** First differing JSON path between a and b, or null when deep-equal. */
function firstDiff(a: Json | undefined, b: Json | undefined, p = ''): string | null {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${p}[length ${a.length} vs ${b.length}]`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDiff(a[i], b[i], `${p}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a) || !(k in b)) return `${p}/${k} (only in ${k in a ? 'web' : 'seed'})`;
      const d = firstDiff(a[k], b[k], `${p}/${k}`);
      if (d) return d;
    }
    return null;
  }
  return a === b ? null : p || '/';
}

const byId = (xs: Json | undefined): Map<string, Json> =>
  new Map(
    (Array.isArray(xs) ? xs : []).map((x, i) => [
      isObj(x) && typeof x.id === 'string' ? x.id : `#${i}`,
      x,
    ]),
  );

/** Name what differs inside one file pair: exam fields, sections, questions, index entries. */
function describeJsonDrift(file: string, web: Json, seed: Json): string[] {
  const out: string[] = [];
  if (Array.isArray(web) && Array.isArray(seed)) {
    const [mw, ms] = [byId(web), byId(seed)];
    for (const id of new Set([...mw.keys(), ...ms.keys()])) {
      if (!mw.has(id) || !ms.has(id))
        out.push(`${file}: entry ${id} only in ${mw.has(id) ? 'web' : 'seed'}`);
      else {
        const d = firstDiff(mw.get(id), ms.get(id));
        if (d) out.push(`${file}: entry ${id} differs at ${d}`);
      }
    }
    return out;
  }
  if (!isObj(web) || !isObj(seed)) return [`${file}: differs at ${firstDiff(web, seed)}`];
  const strip = (o: Obj, k: string) =>
    Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
  const top = firstDiff(strip(web, 'sections'), strip(seed, 'sections'));
  if (top) out.push(`${file}: exam ${String(web.id)} differs at ${top}`);
  const [sw, ss] = [byId(web.sections), byId(seed.sections)];
  for (const sid of new Set([...sw.keys(), ...ss.keys()])) {
    const a = sw.get(sid);
    const b = ss.get(sid);
    if (!isObj(a) || !isObj(b)) {
      out.push(`${file}: section ${sid} only in ${a ? 'web' : 'seed'}`);
      continue;
    }
    const sec = firstDiff(strip(a, 'questions'), strip(b, 'questions'));
    if (sec) out.push(`${file}: section ${sid} differs at ${sec}`);
    const [qw, qs] = [byId(a.questions), byId(b.questions)];
    for (const qid of new Set([...qw.keys(), ...qs.keys()])) {
      if (!qw.has(qid) || !qs.has(qid)) {
        out.push(`${file}: section ${sid} question ${qid} only in ${qw.has(qid) ? 'web' : 'seed'}`);
        continue;
      }
      const d = firstDiff(qw.get(qid), qs.get(qid));
      if (d) out.push(`${file}: section ${sid} question ${qid} differs at ${d}`);
    }
    if ([...qw.keys()].join() !== [...qs.keys()].join() && qw.size === qs.size)
      out.push(`${file}: section ${sid} question order differs`);
  }
  if ([...sw.keys()].join() !== [...ss.keys()].join() && sw.size === ss.size)
    out.push(`${file}: section order differs`);
  return out;
}

/** Every way the web folder differs from what sync-mock-exams.mjs would write there. */
export function mockExamDrift(webDir: string, seedDir: string): string[] {
  const web = jsonFiles(webDir);
  const seed = jsonFiles(seedDir);
  const out: string[] = [];
  if (seed.length === 0) out.push(`no seed mock exams found in ${seedDir}`);
  for (const f of seed)
    if (!web.includes(f)) out.push(`${f}: missing from web (run scripts/sync-mock-exams.mjs)`);
  for (const f of web) if (!seed.includes(f)) out.push(`${f}: web-only, not produced by the seed`);
  for (const f of seed.filter((x) => web.includes(x))) {
    const bw = readFileSync(path.join(webDir, f));
    const bs = readFileSync(path.join(seedDir, f));
    if (bw.equals(bs)) continue;
    let pw: Json;
    let ps: Json;
    try {
      pw = JSON.parse(bw.toString('utf8')) as Json;
      ps = JSON.parse(bs.toString('utf8')) as Json;
    } catch (e) {
      out.push(`${f}: bytes differ and JSON does not parse (${(e as Error).message})`);
      continue;
    }
    const named = describeJsonDrift(f, pw, ps);
    out.push(...(named.length ? named : [`${f}: bytes differ (formatting only, JSON equal)`]));
  }
  return out;
}

// ---- AS-177/AS-179 mixed-script census rule ---------------------------------------------------
// Hebrew letters/points/geresh, NOT maqaf U+05BE, paseq, sof pasuq, nun hafukha (as mixscript179).
const HL =
  '\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u05D0-\u05EA\u05EF-\u05F4\uFB1D-\uFB4F';
const HE = new RegExp(`[${HL}]`);
const LATIN = /[A-Za-z]/;
const CYR = /[\u0400-\u04FF]/;
const TOK_LATIN = new RegExp(`[A-Za-z${HL}]+`, 'g');
const TOK_CYR = new RegExp(`[\u0400-\u04FF${HL}]+`, 'g');
const URL_RE = /https?:\/\/\S+/g;
const MATH_RE = /\$\$.*?\$\$|\$[^$]+\$|\\\\?\(.*?\\\\?\)|\\\\?\[.*?\\\\?\]/g;
/** (file, token) -> why it is intended. mixscript179 lists one (agent-solver-verify.ts), none here. */
export const MIXED_SCRIPT_INTENDED: Record<string, string> = {};

export type MixedHit = { file: string; at: string; token: string; cls: string };

const spans = (s: string, re: RegExp) =>
  [...s.matchAll(re)].map((m) => [m.index, m.index + m[0].length]);

function scanString(file: string, at: string, value: string, hits: MixedHit[]) {
  for (const line of value.split('\n')) {
    if (!HE.test(line)) continue;
    const urls = spans(line, URL_RE);
    const math = spans(line, MATH_RE);
    const inside = (S: number[][], a: number) => S.some(([x, y]) => x! <= a && a < y!);
    for (const [re, other, real] of [
      [TOK_LATIN, LATIN, 'REAL'],
      [TOK_CYR, CYR, 'REAL-CYR'],
    ] as const) {
      for (const m of line.matchAll(re)) {
        const t = m[0];
        if (!HE.test(t) || !other.test(t)) continue;
        const cls = MIXED_SCRIPT_INTENDED[`${file}\u0000${t}`]
          ? 'intended'
          : inside(urls, m.index)
            ? 'url'
            : inside(math, m.index)
              ? 'katex'
              : real;
        hits.push({ file, at, token: t, cls });
      }
    }
  }
}

function walk(file: string, v: Json, at: string, hits: MixedHit[]) {
  if (typeof v === 'string') scanString(file, at, v, hits);
  // Array items with a string id are named by it (/sections[s3]/questions[s3q1]/body_he).
  else if (Array.isArray(v))
    v.forEach((x, i) =>
      walk(file, x, `${at}[${isObj(x) && typeof x.id === 'string' ? x.id : i}]`, hits),
    );
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) walk(file, x, `${at}/${k}`, hits);
}

/** All mixed-script candidates in a folder's JSON strings, classified like mixscript179. */
export function mixedScriptHits(dir: string): MixedHit[] {
  const hits: MixedHit[] = [];
  for (const f of jsonFiles(dir))
    walk(f, JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as Json, '', hits);
  return hits;
}

describe('AS-184 mock-exams: apps/web copy equals scripts/seed_data (sync-mock-exams.mjs)', () => {
  const { web, seed } = mockExamDirs();

  it('every seed mock exam is byte-identical in apps/web, and no web-only file exists', () => {
    const drift = mockExamDrift(web, seed);
    if (drift.length)
      console.error(`[AS-184] mock-exams drift (${web} vs ${seed}):\n  ${drift.join('\n  ')}`);
    expect(drift).toEqual([]);
  });

  it('no mixed-script Hebrew word (HE+Latin / HE+Cyrillic) in either folder (AS-177/AS-179 rule)', () => {
    const real = [
      ...mixedScriptHits(web).map((h) => ({ ...h, dir: 'web' })),
      ...mixedScriptHits(seed).map((h) => ({ ...h, dir: 'seed' })),
    ]
      .filter((h) => h.cls === 'REAL' || h.cls === 'REAL-CYR')
      .map((h) => `${h.dir}/${h.file} ${h.at}: ${h.cls} ${JSON.stringify(h.token)}`);
    if (real.length) console.error(`[AS-184] mixed-script tokens:\n  ${real.join('\n  ')}`);
    expect(real).toEqual([]);
  });
});
