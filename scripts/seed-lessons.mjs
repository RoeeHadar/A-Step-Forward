#!/usr/bin/env node
/**
 * Seed `lessons` + `lesson_questions` from JSON files written to
 * `scripts/seed_data/lessons/*.json` by the authoring process.
 *
 * Source of truth: git-reviewed lesson JSON + `apps/web/src/lib/kg-cross-edges.json`.
 * Neon tables are seeded projections for optional Python services and legacy tooling.
 * The Vercel web runtime reads bundled `lessons-bundle.generated.json` and
 * `kg-cross-edges.json` directly; Neon `kg_edges` is NOT queried by learning-plan
 * or chat agents on the free-tier path.
 *
 * Strategy: per-lesson idempotent. For each input file we DELETE the existing
 * row in `lessons` (cascade drops questions), then INSERT the new lesson and
 * its questions in a single transaction. Question ids change each time.
 * On the live database use the "Lesson refresh" workflow, which keeps a copy
 * first and can put it back (scripts/lesson-refresh.mjs).
 *
 * Usage:
 *   DATABASE_URL=... node scripts/seed-lessons.mjs
 *   add --dir <path> to seed from a custom directory
 *   add --dry-run to skip writes (validation only)
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { neon } from '@neondatabase/serverless';
import { LESSON_COLUMNS, QUESTION_COLUMNS, atomLinks, lessonRow, query, questionRow } from './lib/lesson-rows.mjs';
import { normalizeLesson, validateLesson } from './lib/normalize-lesson.mjs';

const args = new Map();
for (const arg of process.argv.slice(2)) {
  if (!arg.startsWith('--')) continue;
  const [k, v] = arg.slice(2).split('=');
  args.set(k, v ?? 'true');
}
const dir = args.get('dir') ?? 'scripts/seed_data/lessons';
const dryRun = args.get('dry-run') === 'true';

if (!fs.existsSync(dir)) {
  console.error(`lessons dir not found: ${dir}`);
  process.exit(1);
}

const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
console.log(`[seed-lessons] ${files.length} lesson files in ${dir}`);

const Q_KINDS = new Set([
  'mcq', 'mcq_multi', 'true_false', 'open', 'short_answer',
  'fill_blank', 'numeric', 'match', 'ordering', 'derivation',
]);

const lessons = [];
const validationErrors = [];

for (const file of files) {
  const fp = path.join(dir, file);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(fp, 'utf-8'));
  } catch (e) {
    console.error(`[seed-lessons] JSON parse error in ${file}: ${e.message}`);
    process.exit(1);
  }
  const data = normalizeLesson(raw, file);
  const errs = validateLesson(file, data);
  if (errs.length) {
    validationErrors.push({ file, errors: errs });
    continue;
  }
  lessons.push({ file, data });
}

console.log(`[seed-lessons] validated ${lessons.length}/${files.length} lessons`);
if (validationErrors.length) {
  for (const { file, errors } of validationErrors.slice(0, 15)) {
    console.error(`  [invalid] ${file}: ${errors.join('; ')}`);
  }
  if (validationErrors.length > 15) {
    console.error(`  ... and ${validationErrors.length - 15} more invalid files`);
  }
  process.exit(2);
}

if (dryRun) {
  console.log('[seed-lessons] --dry-run: skipping DB writes');
  process.exit(0);
}

const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
if (!url) {
  console.error('DATABASE_URL must be set');
  process.exit(1);
}
const sql = neon(url);

let inserted = 0;
let questionsInserted = 0;
const errors = [];

for (const { file, data } of lessons) {
  try {
    // One transaction per lesson: a reader sees the old lesson or the new one,
    // and the whole refresh takes one round trip per lesson.
    const lessonId = randomUUID();
    const links = atomLinks(data);
    const questions = data.questions.map((q) => ({ lesson_id: lessonId, ...questionRow(q) }));
    await sql.transaction([
      sql`DELETE FROM lessons WHERE concept_id = ${data.concept_id}`,
      query(
        sql,
        `INSERT INTO lessons (id, ${LESSON_COLUMNS}) SELECT id, ${LESSON_COLUMNS} FROM jsonb_populate_record(NULL::lessons, $1::jsonb)`,
        [JSON.stringify({ id: lessonId, ...lessonRow(data) })],
      ),
      query(
        sql,
        `INSERT INTO lesson_questions (lesson_id, ${QUESTION_COLUMNS}) SELECT lesson_id, ${QUESTION_COLUMNS} FROM jsonb_populate_recordset(NULL::lesson_questions, $1::jsonb)`,
        [JSON.stringify(questions)],
      ),
      sql`
        INSERT INTO skill_atoms (id, subject, difficulty)
        SELECT skill_atom, ${data.subject}, 'medium'
        FROM jsonb_to_recordset(${JSON.stringify(links)}::jsonb) AS x(skill_atom text)
        ON CONFLICT (id) DO NOTHING
      `,
      sql`
        INSERT INTO lesson_skill_atoms (lesson_id, skill_atom, role)
        SELECT ${lessonId}::uuid, skill_atom, role
        FROM jsonb_to_recordset(${JSON.stringify(links)}::jsonb) AS x(skill_atom text, role text)
      `,
    ]);
    questionsInserted += questions.length;

    inserted += 1;
    console.log(`  [ok] ${data.concept_id} (${data.questions.length} q, ${links.length} atoms)`);
  } catch (err) {
    console.error(`  [fail] ${file}: ${err.message}`);
    errors.push({ file, error: err.message });
  }
}

try {
  const crossEdgesPath = 'apps/web/src/lib/kg-cross-edges.json';
  if (fs.existsSync(crossEdgesPath)) {
    const crossEdges = JSON.parse(fs.readFileSync(crossEdgesPath, 'utf-8'));
    const edges = crossEdges.edges ?? [];
    let edgesUpserted = 0;
    for (const e of edges) {
      if (!e.src || !e.dst || !e.relation) continue;
      await sql`
        INSERT INTO kg_edges (src_concept, dst_concept, relation, weight, note)
        VALUES (${e.src}, ${e.dst}, ${e.relation}, ${e.weight ?? 1.0}, ${e.note ?? null})
        ON CONFLICT (src_concept, dst_concept, relation)
        DO UPDATE SET weight = EXCLUDED.weight, note = EXCLUDED.note
      `;
      edgesUpserted += 1;
    }
    console.log(`[seed-lessons] kg_edges upserted=${edgesUpserted}`);
  }
} catch (err) {
  console.warn(`[seed-lessons] kg_edges backfill failed (non-fatal): ${err.message}`);
}

console.log(
  `[seed-lessons] Done: lessons inserted=${inserted}/${lessons.length}, questions inserted=${questionsInserted}, errors=${errors.length}`,
);
if (errors.length) process.exit(3);
