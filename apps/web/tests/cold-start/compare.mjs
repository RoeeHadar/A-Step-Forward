/**
 * Compares two production builds on the same machine:
 *   node tests/cold-start/compare.mjs <before webDir> <after webDir> [cold starts per case]
 *
 * 1. content: every lesson page, and the prompts sent by tutor and quiz, must be identical;
 *    only a passage that showed a broken formula before may differ, and must show none now,
 *    the list of versions of a lesson that gained or lost one, and the text of a link to a
 *    lesson that got a new title, or that title in the text. A rewritten lesson must open
 *    without an error
 * 2. entries: how many pages and routes load the lesson bundle when their code is loaded
 * 3. CPU: per cold request (alternating builds) and per repeat visit
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coldRequest, SCENARIOS, startServer, testEnv, writeRows } from './lib.mjs';
import { onlyRepairsFormulas } from './repaired.mjs';

const [before, after] = process.argv.slice(2, 4).map((p) => path.resolve(p));
const N = Number(process.argv[4] ?? 10);
const rows = writeRows(before);
const builds = { before, after };
// Lessons rewritten between the two builds. Their pages are meant to differ when the
// lesson comes from the lessons file, so those comparisons leave them out and list them.
const lessonsOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'src/lib/lessons-bundle.generated.json'), 'utf8'));
const [authoredBefore, authoredAfter] = [lessonsOf(before), lessonsOf(after)];
const rewritten = new Set(rows.ids.filter((id) => JSON.stringify(authoredBefore[id]) !== JSON.stringify(authoredAfter[id])));
// Lessons that gained or lost a version for one level. The page names its versions, so that
// one list is meant to differ. Everything else on the page must still be the same.
const versionsOf = (lessons, id) => Object.keys(lessons).filter((k) => k.startsWith(`${id}__`)).sort().join();
const versioned = new Set(rows.ids.filter((id) => versionsOf(authoredBefore, id) !== versionsOf(authoredAfter, id)));
// Lessons with a new title. Links to them show the title, so the text of those links is left out.
const renamed = rows.ids.filter((id) => ['title_he', 'title_en'].some((k) => authoredBefore[id]?.lesson?.[k] !== authoredAfter[id]?.lesson?.[k]));
// A level's page can show the general lesson of its topic, which may be the rewritten one.
const general = (id) => id.replace(/__(?:\dpt|uni)$/, '');
const onPurpose = (id) => rewritten.has(id) || rewritten.has(general(id));
const linkTo = `concept/(${renamed.join('|')})`;
const RENAMED_MD = new RegExp(`\\[[^\\[\\]\\n]*\\]\\((/learn/\\w+/${linkTo})\\)`, 'g');
const RENAMED_HTML = new RegExp(`(<a\\b[^>]*/learn/\\w+/${linkTo}"[^>]*>)[\\s\\S]*?</a>`, 'g');
const RENAMED_REF = new RegExp(`("href":"/learn/\\w+/${linkTo}"[^{}]*"children":)"(?:[^"\\\\]|\\\\.)*"`, 'g');
// A mention of a topic without a lesson of its own shows, without a link, the title of the
// lesson that stands in for it (linkConceptRefs in lib/lesson-concept-refs.ts).
// The title fields stay: they show below whether a page has the old lesson or the new one.
const plain = (t) => [JSON.stringify(t).slice(1, -1), t.replaceAll('&', '&amp;')];
const oldAndNew = [...new Set(renamed.flatMap((id) => [authoredBefore, authoredAfter].flatMap((l) => ['title_he', 'title_en'].map((k) => l[id]?.lesson?.[k]))).filter(Boolean).flatMap(plain))]
  .sort((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const RENAMED_TEXT = new RegExp(`(?<!"title_(?:he|en)":")(?:${oldAndNew.join('|')})`, 'g');
/** Longer link text also changes the length that the page writes in front of a passage. */
const withoutNewTitles = (text) => {
  if (!renamed.length) return text;
  const masked = text.replace(RENAMED_MD, '[TITLE]($1)').replace(RENAMED_HTML, '$1TITLE</a>').replace(RENAMED_REF, '$1"TITLE"').replace(RENAMED_TEXT, 'TITLE');
  return masked === text ? text : masked.replace(/:T[0-9a-f]+,/g, ':T,');
};
const out = [];
const say = (line = '') => { console.log(line); out.push(line); };
const only = (process.env.COMPARE_ONLY ?? 'content,entries,cold,repeat').split(',');
let failed = false;

/** Drops what differs between any two builds: asset hashes, module numbers, the build id. */
const normalise = (html, webDir) => {
  const buildId = fs.readFileSync(path.join(webDir, '.next/BUILD_ID'), 'utf8').trim();
  return html.replaceAll(buildId, 'BUILD').replace(/_next\/static\/[^"'\\ )]+/g, 'ASSET').replace(/static\/chunks\/[^"'\\ )]+/g, 'ASSET');
};
const visible = (html) => sameSpelling(html.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<link\b[^>]*>/g, ''));
/** React and KaTeX write the same HTML differently: escaped quotes, empty tags, spaces and a last ; in styles. */
const sameSpelling = (html) => html
  .replace(/&#x27;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/<(\w+)([^<>]*?)\s*\/>/g, '<$1$2></$1>')
  .replace(/style="([^"]*)"/g, (_, css) => `style="${css.replace(/;$/, '').replace(/\s*([:;])\s*/g, '$1')}"`);
/**
 * React sends a text of 1,024 characters or more in a row of its own (`1f:T4b0,…`) and points to it with
 * "$1f"; a shorter one stays where it is used. A new title inside a text can move it across that
 * line, so every text is put back where it is used.
 */
const textsInPlace = (flight) => {
  const bytes = Buffer.from(flight);
  const texts = new Map();
  const rows = [];
  for (let at = 0; at < bytes.length;) {
    const own = /^([0-9a-f]+):T([0-9a-f]+),/.exec(bytes.toString('latin1', at, at + 40));
    const from = at + (own ? own[0].length : 0);
    const newline = bytes.indexOf(10, at);
    const to = own ? from + parseInt(own[2], 16) : newline < 0 ? bytes.length : newline;
    if (own) texts.set(own[1], bytes.toString('utf8', from, to));
    else rows.push(bytes.toString('utf8', at, to));
    at = own ? to : to + 1;
    if (own && at < bytes.length && !/^[0-9a-f]*:/.test(bytes.toString('latin1', at, at + 20))) throw new Error(`text row ${own[1]} does not end where a row starts`);
  }
  const used = new Set();
  const page = rows.join('\n').replace(/"\$([0-9a-f]+)"/g, (ref, id) => (texts.has(id) ? (used.add(id), JSON.stringify(texts.get(id))) : ref));
  return [page, ...[...texts].filter(([id]) => !used.has(id)).map(([, text]) => text)].join('\n');
};
/**
 * Everything the page hands to the browser code, including questions that are
 * not on screen yet. Lines are sorted and reference numbers dropped, because
 * they depend on streaming order; code references only keep their export name,
 * and the random id that Next.js gives each request is masked. Whether a link
 * loads ahead of a click is not content; prefetch.mjs checks that.
 */
const payload = (html) => {
  const flight = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map((m) => JSON.parse(m[1])).join('');
  return textsInPlace(flight)
    .split('\n')
    .map((l) => l.replace(/^[0-9a-f]+:/, '').replace(/^I\[.*,"([^"]*)"(?:,\d+)?\]$/, 'CODE $1').replace(/^(?:HL|T[0-9a-f]+,)/, '').replace(/"\$(?:L|@|F|Q|W|h)?[0-9a-f]+((?::[^"]*)?)"/g, '"REF$1"').replace(/(\["\$","REF",)"[\w-]{21}v"/g, '$1"REQUEST"').replace(/"prefetch":false,?/g, ''))
    .sort();
};
const firstDiff = (a, b) => {
  const inB = new Set(b);
  const inA = new Set(a);
  const [x, y] = [a.find((l) => !inB.has(l)) ?? '', b.find((l) => !inA.has(l)) ?? ''];
  let i = 0;
  while (i < x.length && x[i] === y[i]) i += 1;
  return `before "${x.slice(Math.max(0, i - 60), i + 120)}" | after "${y.slice(Math.max(0, i - 60), i + 120)}"`;
};
const lessonPage = async (server, webDir, id) => {
  const res = await fetch(`${server.base}/learn/calculus_1/concept/${id}`);
  const html = normalise(await res.text(), webDir);
  const lines = payload(html);
  if (versioned.has(general(id))) lines.forEach((l, i) => { lines[i] = l.replace(/"variantTracks":\[[^\]]*\]/, '"variantTracks":"CHANGED"'); });
  const shown = versioned.has(general(id)) ? visible(html).replace(/<nav\b[^>]*aria-label="(?:רמת השיעור|Lesson level)"[^>]*>[\s\S]*?<\/nav>/, '') : visible(html);
  return { status: res.status, visible: withoutNewTitles(shown), payload: withoutNewTitles(lines.join('\n')).split('\n').sort(), size: html.length };
};
const same = (a, b) => a.status === b.status && a.visible === b.visible && a.payload.join('\n') === b.payload.join('\n');

if (only.includes('content')) {
  say('## Same content');
  const servers = { before: await startServer(before, rows.dir), after: await startServer(after, rows.dir) };
  const each = (n, k) => rows.ids.filter((_, i) => i % n === k);
  // The comparison itself: silent for the same page twice, loud for one changed word.
  // Without rewritten lessons: they differ anyway, and opening one loads the bundle.
  const sample = each(40, 0).filter((id) => !onPurpose(id));
  for (const s of Object.values(servers)) await s.probe('?db=same');
  let noise = 0;
  for (const id of sample) {
    const [a, b] = [await lessonPage(servers.before, before, id), await lessonPage(servers.before, before, id)];
    if (!same(a, b)) { noise += 1; say(`  - ${id}: ${firstDiff(a.payload, b.payload)}`); }
  }
  await servers.after.probe('?db=edited');
  let caught = 0;
  for (const id of sample) if (!same(await lessonPage(servers.before, before, id), await lessonPage(servers.after, after, id))) caught += 1;
  if (!sample.length || noise || caught !== sample.length) failed = true;
  say(`- the comparison itself: same build twice differs on ${noise} of ${sample.length} pages, one edited word is noticed on ${caught} of ${sample.length}`);
  if (rewritten.size) say(`- lesson text or answers changed on purpose: ${[...rewritten].join(', ')}; shown as before or in the new version`);
  if (versioned.size) say(`- versions per level changed on purpose: ${[...versioned].join(', ')}; the list of versions is left out of the comparison`);
  if (renamed.length) say(`- new title on purpose: ${renamed.join(', ')}; these titles are left out of the comparison`);
  for (const [db, sampled] of [['same', rows.ids], ['thin', each(8, 0)], ['missing', each(8, 1)], ['down', each(8, 2)]]) {
    const ids = sampled.filter((id) => !onPurpose(id));
    const bad = [];
    const broken = []; // error page on the after-build: fails the check
    const fixed = []; // error page on the before-build only
    const repaired = []; // same data, and only broken formulas look different
    for (const s of Object.values(servers)) await s.probe(`?db=${db}`);
    for (const id of ids) {
      const [a, b] = await Promise.all([lessonPage(servers.before, before, id), lessonPage(servers.after, after, id)]);
      if (b.status >= 500) broken.push(id);
      else if (a.status >= 500 && b.status === 200 && b.size >= 5000) fixed.push(id);
      else if (a.status === 200 && b.status === 200 && b.size >= 5000 && a.payload.join('\n') === b.payload.join('\n') && onlyRepairsFormulas(a.visible, b.visible)) repaired.push(id);
      else if (a.status !== 200 || a.size < 5000 || !same(a, b)) bad.push(`${id} (${a.status}/${b.status}${a.visible !== b.visible ? ', visible part' : ''}): ${firstDiff(a.payload, b.payload)}`);
    }
    const loaded = (await servers.after.probe()).big.length > 0;
    // After the question above: a rewritten lesson that is newer than the database loads the bundle.
    for (const id of sampled.filter(onPurpose)) {
      const [a, b] = await Promise.all([lessonPage(servers.before, before, id), lessonPage(servers.after, after, id)]);
      const titles = [id, general(id)].filter((k) => rewritten.has(k)).map((k) => JSON.stringify(authoredAfter[k]?.lesson?.title_he ?? '').slice(1, -1)).filter(Boolean);
      const page = b.payload.join('\n');
      // With the whole database there, it shows the old copy unchanged, the new lesson, or the old
      // text with the new questions when there are more of them (mergeLessonWithBundle).
      const newQuestions = [id, general(id)].some((k) => rewritten.has(k) && page.includes(`"id":"${k}-q1"`));
      if (b.status !== 200 || b.size < 5000) broken.push(id);
      else if (db === 'same' && !same(a, b) && !newQuestions && !titles.some((title) => page.includes(`"title_he":"${title}"`))) bad.push(`${id}: neither the old lesson nor the new one: ${firstDiff(a.payload, b.payload)}`);
    }
    if (bad.length || broken.length || (db === 'same' && loaded)) failed = true;
    say(`- database ${db}: ${ids.length - bad.filter((x) => !x.includes(': neither the old')).length - broken.filter((id) => !onPurpose(id)).length - fixed.length - repaired.length} of ${ids.length} lesson pages identical, ${bad.length} differ, ${broken.length} answer with an error on the after-build, ${fixed.length} on the before-build only; after-build has loaded the bundle by now: ${loaded}`);
    if (broken.length) say(`  - error on the after-build: ${broken.join(', ')}`);
    if (fixed.length) say(`  - fixed: ${fixed.join(', ')}`);
    if (repaired.length) say(`  - only broken formulas repaired (${repaired.length}): ${repaired.join(', ')}`);
    bad.slice(0, 3).forEach((x) => say(`  - ${x}`));
  }
  const errors = servers.before.log().split('\n').filter((l) => /error/i.test(l));
  if (errors.length) say(`- errors in the log of the before-build: ${[...new Set(errors.map((l) => l.trim().slice(0, 300)))].slice(0, 5).join(' | ')}`);
  console.log(servers.before.log().slice(-3000));
  for (const s of Object.values(servers)) await s.stop();
  for (const s of SCENARIOS.filter((x) => /quiz|chat/.test(x.name))) {
    for (const db of ['same', 'thin']) {
      const [a, b] = [await coldRequest(before, rows.dir, { ...s, db }), await coldRequest(after, rows.dir, { ...s, db })];
      const clean = (r) => JSON.stringify(r.prompts).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, 'TIME').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID');
      const equal = a.prompts.length > 0 && clean(a) === clean(b) && a.status === b.status;
      if (!equal) failed = true;
      say(`- ${s.name}, database ${db}: ${equal ? 'identical' : 'DIFFERENT'} prompts (${a.prompts.length}, ${clean(a).length} characters, lesson guidance ${/derivative/i.test(clean(a)) ? 'present' : 'absent'}); bundle loaded before ${a.bundle}, after ${b.bundle}`);
    }
  }
  say();
}

if (only.includes('entries')) {
  say('## Pages and routes that load the lesson bundle when their code is loaded');
  const preload = path.join(path.dirname(fileURLToPath(import.meta.url)), 'preload.mjs');
  for (const [k, dir] of Object.entries(builds)) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.next/server/app-paths-manifest.json'), 'utf8'));
    const entries = Object.entries(manifest);
    const hit = [];
    const errors = [];
    const code = (file) => `globalThis.AsyncLocalStorage=require('async_hooks').AsyncLocalStorage;require('next/dist/server/require-hook');require('next/dist/server/node-environment');const M=require('module'),c=M.prototype._compile;let n=0;M.prototype._compile=function(s,...r){if(s.length>5e6)n++;return c.call(this,s,...r)};require(${JSON.stringify(path.join(dir, '.next/server', file))});process.stdout.write('BIG='+n);process.exit(0)`;
    const queue = [...entries];
    await Promise.all([1, 2, 3, 4].map(async () => {
      for (let e = queue.shift(); e; e = queue.shift()) {
        const [name, file] = e;
        const stdout = await new Promise((resolve) => execFile(process.execPath, ['--import', preload, '-e', code(file)], { cwd: dir, env: { PATH: process.env.PATH, ...testEnv, COLD_START_ROWS: rows.dir } }, (err, so, se) => resolve(so || `ERR ${se.slice(0, 200)}`)));
        const n = /BIG=(\d+)/.exec(stdout)?.[1];
        if (n == null) errors.push(`${name}: ${stdout}`);
        else if (Number(n) > 0) hit.push(name);
      }
    }));
    say(`- ${k}: ${hit.length} of ${entries.length} (${entries.filter(([n]) => n.endsWith('/page')).length} pages, ${entries.filter(([n]) => n.endsWith('/route')).length} routes)${errors.length ? `; could not load ${errors.length}: ${errors.slice(0, 2).join(' | ')}` : ''}`);
    if (k === 'after' && hit.length) { failed = true; say(`  ${hit.join(', ')}`); }
  }
  const size = (dir) => {
    const found = [];
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : found.push([fs.statSync(path.join(d, e.name)).size, e.name])));
    walk(path.join(dir, '.next/static'));
    return found.sort((a, b) => b[0] - a[0])[0];
  };
  for (const [k, dir] of Object.entries(builds)) { const [bytes, name] = size(dir); say(`- ${k}: largest file sent to browsers is ${(bytes / 1e6).toFixed(1)} MB (${name})`); }
  say();
}

const stats = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return { median: s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2, min: s[0], max: s.at(-1) }; };

if (only.includes('cold')) {
  const show = (xs) => { const { median, min, max } = stats(xs); return `${median.toFixed(0)} (${min.toFixed(0)} to ${max.toFixed(0)})`; };
  say(`## CPU for the first request to a fresh server, ms: middle value (lowest to highest) of ${N}`);
  say('| Request | Before | After | Change |');
  say('| --- | --- | --- | --- |');
  for (const s of SCENARIOS) {
    const got = { before: [], after: [] };
    for (let i = 0; i < N; i += 1) for (const k of i % 2 ? ['after', 'before'] : ['before', 'after']) got[k].push((await coldRequest(builds[k], rows.dir, s)).cpuMs);
    say(`| ${s.name} | ${show(got.before)} | ${show(got.after)} | ${(stats(got.after).median - stats(got.before).median).toFixed(0)} |`);
  }
}

if (only.includes('repeat')) {
  say('## CPU per repeat visit, ms: middle value (lowest to highest) of 20 rounds of 20, builds taking turns');
  say('| Request | Build | CPU | Pauses for memory clean-up | Memory in use, MB |');
  say('| --- | --- | --- | --- | --- |');
  for (const s of SCENARIOS.filter((x) => /control|rejected|subject|in database|card|poll/.test(x.name) && !x.db)) {
    const hit = async (server, n) => { for (let i = 0; i < n; i += 1) await (await fetch(server.base + s.path, s.init?.())).text(); };
    const servers = { before: await startServer(before, rows.dir), after: await startServer(after, rows.dir) };
    if (/in database/.test(s.name)) {
      // Same code as "after", but with the bundle in memory: tells apart what the
      // changed code costs from what a smaller heap costs.
      const k = 'after, lessons file loaded first';
      servers[k] = await startServer(after, rows.dir);
      await servers[k].probe('?db=thin');
      await hit(servers[k], 1);
      if (!(await servers[k].probe('?db=same')).big.length) throw new Error('the bundle was not loaded');
    }
    const names = Object.keys(servers);
    const got = Object.fromEntries(names.map((k) => [k, { cpu: [], gc: [], heap: 0 }]));
    for (const server of Object.values(servers)) await hit(server, 200);
    for (let r = 0; r < 20; r += 1) {
      for (const k of r % 2 ? [...names].reverse() : names) {
        const start = await servers[k].probe();
        await hit(servers[k], 20);
        const end = await servers[k].probe();
        got[k].cpu.push((end.cpuMs - start.cpuMs) / 20);
        got[k].gc.push((end.gcMs - start.gcMs) / 20);
        got[k].heap = end.heapMb;
      }
    }
    for (const server of Object.values(servers)) await server.stop();
    const f = (xs) => { const { median, min, max } = stats(xs); return `${median.toFixed(1)} (${min.toFixed(1)} to ${max.toFixed(1)})`; };
    for (const k of names) say(`| ${s.name} | ${k} | ${f(got[k].cpu)} | ${stats(got[k].gc).median.toFixed(1)} | ${got[k].heap.toFixed(0)} |`);
  }
}
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${out.join('\n')}\n`);
process.exit(failed ? 1 : 0);
