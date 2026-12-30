#!/usr/bin/env node
/**
 * Look before, and undo after, a refresh of the lessons in the live database.
 * The refresh itself is seed-lessons.mjs.
 *
 *   node scripts/lesson-refresh.mjs preview --out=<file>   read only: saves the current
 *        lesson tables to <file> and prints what a refresh would change
 *        (--expect-no-change: fail when a refresh would still change something)
 *   node scripts/lesson-refresh.mjs undo --in=<file>       puts the lesson tables back as
 *        they are in <file>, with the same ids, in one transaction
 *
 * Reads and writes lesson content only, never learners' data. An undo keeps
 * skill_atoms rows that the refresh added; nothing links to them any more.
 */
import fs from 'node:fs';
import path from 'node:path';
import { neon } from '@neondatabase/serverless';
import { LESSON_COLUMNS, QUESTION_COLUMNS, lessonRow, query, questionRow } from './lib/lesson-rows.mjs';
import { normalizeLesson, validateLesson } from './lib/normalize-lesson.mjs';

const TABLES = ['lessons', 'lesson_questions', 'lesson_skill_atoms'];
/** The live database has no kg_edges table; the seed skips it there. */
const OPTIONAL_TABLES = ['kg_edges'];
const LESSONS_DIR = 'scripts/seed_data/lessons';

const [mode, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(rest.map((a) => a.replace(/^--/, '').split('=')));
const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
if (!url) fail('DATABASE_URL must be set');
// The driver's own message would print the whole address.
if (!URL.canParse(url) || !new URL(url).hostname) fail('DATABASE_URL is not a valid address');
const sql = neon(url);

function fail(message) {
  console.error(`[lesson-refresh] ${message}`);
  process.exit(1);
}

/** Text that is equal when the values are, whatever the key order (jsonb sorts keys). */
function canonical(value) {
  return JSON.stringify(value ?? null, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
      : v,
  );
}
const changedColumns = (columns, before, after) =>
  columns.filter((c) => canonical(before[c]) !== canonical(after[c]));

function lessonsFromFiles() {
  return fs.readdirSync(LESSONS_DIR).filter((f) => f.endsWith('.json')).sort().map((file) => {
    const data = normalizeLesson(JSON.parse(fs.readFileSync(path.join(LESSONS_DIR, file), 'utf-8')), file);
    const errors = validateLesson(file, data);
    if (errors.length) fail(`${file}: ${errors.join('; ')}`);
    return { ...lessonRow(data), questions: data.questions.map(questionRow) };
  });
}

function compare(tables, files) {
  const live = new Map(tables.lessons.map((l) => [l.concept_id, { ...l, questions: new Map() }]));
  const byId = new Map([...live.values()].map((l) => [l.id, l]));
  for (const q of tables.lesson_questions) byId.get(q.lesson_id).questions.set(q.ord, q);

  const report = { new: [], changed: [], same: [], onlyLive: [] };
  for (const file of files) {
    const before = live.get(file.concept_id);
    if (!before) {
      report.new.push({ id: file.concept_id, questions: file.questions.length });
      continue;
    }
    live.delete(file.concept_id);
    const ords = new Set(file.questions.map((q) => q.ord));
    const entry = {
      id: file.concept_id,
      lesson: changedColumns(LESSON_COLUMNS, before, file),
      added: file.questions.filter((q) => !before.questions.has(q.ord)).length,
      removed: [...before.questions.keys()].filter((ord) => !ords.has(ord)).length,
      changed: file.questions.filter(
        (q) => before.questions.has(q.ord) && changedColumns(QUESTION_COLUMNS, before.questions.get(q.ord), q).length,
      ).length,
      before: before.questions.size,
      after: file.questions.length,
    };
    const same = !entry.lesson.length && !entry.added && !entry.removed && !entry.changed;
    report[same ? 'same' : 'changed'].push(entry);
  }
  report.onlyLive = [...live.keys()];
  return report;
}

function printReport(report, tables, files) {
  const sum = (list, key) => list.reduce((n, e) => n + e[key], 0);
  const lines = [
    '# Lesson refresh: what would change',
    '',
    '| | Live now | After a refresh |',
    '|---|---|---|',
    `| Lessons | ${tables.lessons.length} | ${files.length + report.onlyLive.length} |`,
    `| Questions | ${tables.lesson_questions.length} | ${sum(report.new, 'questions') + sum(report.changed, 'after') + sum(report.same, 'after') + tables.lesson_questions.filter((q) => report.onlyLive.includes(tables.lessons.find((l) => l.id === q.lesson_id).concept_id)).length} |`,
    '',
    `- New lessons: ${report.new.length}, with ${sum(report.new, 'questions')} questions`,
    `- Lessons with changes: ${report.changed.length} (questions: ${sum(report.changed, 'added')} added, ${sum(report.changed, 'changed')} changed, ${sum(report.changed, 'removed')} removed)`,
    `- Lessons already the same: ${report.same.length}`,
    '- Every question gets a new id, in all lessons, because a refresh writes them again',
    `- Lessons only in the live database, left as they are: ${report.onlyLive.length}${report.onlyLive.length ? ` (${report.onlyLive.join(', ')})` : ''}`,
    '',
    '| Lesson | Lesson parts that change | Questions before | after | added | changed | removed |',
    '|---|---|---|---|---|---|---|',
    ...report.changed.map((e) => `| ${e.id} | ${e.lesson.join(', ') || 'none'} | ${e.before} | ${e.after} | ${e.added} | ${e.changed} | ${e.removed} |`),
    ...report.new.map((e) => `| ${e.id} | new lesson | 0 | ${e.questions} | ${e.questions} | 0 | 0 |`),
  ];
  console.log(lines.join('\n'));
}

/** A refresh and an undo delete lessons, so a table that hangs on them must be in the copy. */
async function stopOnUnknownDependents() {
  const rows = await query(sql, `SELECT DISTINCT conrelid::regclass::text AS t FROM pg_constraint
    WHERE contype = 'f' AND confrelid = ANY($1::regclass[])`, [TABLES]);
  const unknown = rows.map((r) => r.t).filter((t) => !TABLES.includes(t));
  if (unknown.length) fail(`these tables depend on lessons and are not in the copy: ${unknown.join(', ')}`);
}

async function preview(out, expectNoChange) {
  if (!out) fail('preview needs --out=<file>');
  const files = lessonsFromFiles();
  const readOnly = { readOnly: true, isolationLevel: 'RepeatableRead' };
  await stopOnUnknownDependents();
  const present = await query(sql, 'SELECT t FROM unnest($1::text[]) t WHERE to_regclass(t) IS NOT NULL', [OPTIONAL_TABLES]);
  const names = [...TABLES, ...present.map((r) => r.t)];
  const rows = await sql.transaction(names.map((t) => query(sql, `SELECT to_jsonb(t) AS row FROM ${t} t`)), readOnly);
  const tables = Object.fromEntries(names.map((t, i) => [t, rows[i].map((r) => r.row)]));
  fs.writeFileSync(out, JSON.stringify(tables));
  const report = compare(tables, files);
  printReport(report, tables, files);
  if (expectNoChange && report.new.length + report.changed.length) fail('the live lessons differ from the lesson files');
}

async function undo(file) {
  if (!file) fail('undo needs --in=<file>');
  const tables = JSON.parse(fs.readFileSync(file, 'utf-8'));
  if (TABLES.some((t) => !Array.isArray(tables[t])) || !tables.lessons.length || !tables.lesson_questions.length) {
    fail(`${file} is not a full copy of the lesson tables, so nothing was changed`);
  }
  await stopOnUnknownDependents();
  const optional = OPTIONAL_TABLES.filter((t) => Array.isArray(tables[t]));
  await sql.transaction([
    query(sql, 'DELETE FROM lessons'), // takes lesson_questions and lesson_skill_atoms along
    ...optional.map((t) => query(sql, `DELETE FROM ${t}`)),
    ...[...TABLES, ...optional].map((t) =>
      query(sql, `INSERT INTO ${t} SELECT * FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb)`, [JSON.stringify(tables[t])]),
    ),
  ]);
  console.log(`[lesson-refresh] put back ${tables.lessons.length} lessons and ${tables.lesson_questions.length} questions`);
}

if (mode === 'preview') await preview(args.out, 'expect-no-change' in args);
else if (mode === 'undo') await undo(args.in);
else fail('use preview or undo');
