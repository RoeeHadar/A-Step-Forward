#!/usr/bin/env node
/**
 * Set up the table the tutor's lesson search reads (kg_chunks), over the Neon
 * HTTP driver. Same table as Alembic 0024_kg_chunks_rag, so a later
 * `alembic upgrade head` finds it in place.
 *
 *   node scripts/apply-rag-schema.mjs --preview   read only: say what is there and
 *        what a setup would do
 *   node scripts/apply-rag-schema.mjs             set up. A kg_chunks in the old shape
 *        (0006, 384 numbers per row, no lang column) is renamed to
 *        kg_chunks_before_lesson_search, never dropped. Safe to run again.
 *   node scripts/apply-rag-schema.mjs --undo      drop the new table (its rows are built
 *        from the lesson files) and put the renamed one back
 *
 * Each change is one transaction: it happens completely or not at all.
 * Reads DATABASE_URL from env or apps/web/.env.local. Outside the dev database a
 * change needs --force; --preview does not.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const WEB = path.join(ROOT, 'apps/web');
const require = createRequire(path.join(WEB, 'package.json'));
const { neon } = require('@neondatabase/serverless');

const PREVIEW = process.argv.includes('--preview');
const UNDO = process.argv.includes('--undo');
const FORCE = PREVIEW || process.argv.includes('--force');
const DEV_HOST_MARKER = 'ep-purple-term';
const PROD_HOST_MARKERS = ['ep-plain-sea'];

function resolveDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envFile = path.join(WEB, '.env.local');
  const text = fs.readFileSync(envFile, 'utf-8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^DATABASE_URL\s*=\s*(.+)$/);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  throw new Error('DATABASE_URL not found in env or apps/web/.env.local');
}

function maskHost(url) {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return '(unparseable url)';
  }
}

const url = resolveDatabaseUrl();
const host = (() => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
})();

console.log(`target: ${maskHost(url)}`);

if (PROD_HOST_MARKERS.some((m) => host.includes(m)) && !FORCE) {
  console.error('REFUSING: target looks like PRODUCTION. Pass --force only if intentional.');
  process.exit(1);
}
if (!host.includes(DEV_HOST_MARKER) && !FORCE) {
  console.error(
    `REFUSING: target host does not look like the DEV branch (${DEV_HOST_MARKER}). Pass --force to override.`,
  );
  process.exit(1);
}

const sql = neon(url);

/**
 * Run a raw SQL string through the neon tagged-template (older driver versions
 * don't expose `sql.query`). We hand it a proper template-strings array (with a
 * `.raw` prop) and no interpolated values, so the text is used verbatim.
 */
function run(text) {
  const strings = [text];
  strings.raw = [text];
  return sql(strings);
}

const TABLE = 'kg_chunks';
const ASIDE = 'kg_chunks_before_lesson_search';
const EMBED_DIM = 1024;
const REQUIRED_COLUMNS = [
  'lang', 'source_type', 'source_doc_id', 'concept_id', 'content_hash', 'tsv', 'embedding',
];

const SETUP = [
  'CREATE EXTENSION IF NOT EXISTS vector',
  'CREATE EXTENSION IF NOT EXISTS pg_trgm',
  `CREATE TABLE IF NOT EXISTS kg_chunks (
    id VARCHAR(160) PRIMARY KEY,
    document_id VARCHAR(128) NOT NULL,
    source_type VARCHAR(32) NOT NULL,
    source_doc_id VARCHAR(128) NOT NULL,
    concept_id VARCHAR(128),
    lang VARCHAR(8) NOT NULL,
    ordinal INTEGER NOT NULL,
    heading VARCHAR(512),
    text TEXT NOT NULL,
    token_count INTEGER,
    content_hash VARCHAR(64),
    embedding vector(${EMBED_DIM}),
    provenance JSONB,
    tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(text, ''))) STORED,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  'CREATE INDEX IF NOT EXISTS kg_chunks_embedding_hnsw_idx ON kg_chunks USING hnsw (embedding vector_cosine_ops)',
  'CREATE INDEX IF NOT EXISTS kg_chunks_tsv_idx ON kg_chunks USING gin (tsv)',
  'CREATE INDEX IF NOT EXISTS kg_chunks_text_trgm_idx ON kg_chunks USING gin (text gin_trgm_ops)',
  'CREATE INDEX IF NOT EXISTS kg_chunks_source_idx ON kg_chunks (source_type, source_doc_id)',
  'CREATE INDEX IF NOT EXISTS kg_chunks_concept_id_idx ON kg_chunks (concept_id)',
  'CREATE INDEX IF NOT EXISTS kg_chunks_lang_idx ON kg_chunks (lang)',
  'CREATE INDEX IF NOT EXISTS kg_chunks_content_hash_idx ON kg_chunks (content_hash)',
  'CREATE INDEX IF NOT EXISTS kg_chunks_document_id_idx ON kg_chunks (document_id)',
];

/** What `table` looks like now, or null when it does not exist. */
async function describe(table) {
  const columns = await run(
    `SELECT a.attname AS name, a.atttypmod AS typmod, a.attnotnull AS required
     FROM pg_attribute a
     WHERE a.attrelid = to_regclass('public.${table}') AND a.attnum > 0 AND NOT a.attisdropped`,
  );
  if (columns.length === 0) return null;
  const names = columns.map((c) => c.name);
  const embedding = columns.find((c) => c.name === 'embedding');
  const [stats] = await run(
    `SELECT count(*)::int AS rows, count(DISTINCT document_id)::int AS documents,
            min(created_at)::date::text AS first, max(created_at)::date::text AS last
     FROM ${table}`,
  );
  const missing = REQUIRED_COLUMNS.filter((c) => !names.includes(c));
  const problems = [
    ...(missing.length ? [`no column ${missing.join(', ')}`] : []),
    ...(embedding && embedding.typmod !== EMBED_DIM
      ? [`embedding holds ${embedding.typmod} numbers, not ${EMBED_DIM}`]
      : []),
    ...(embedding?.required ? ['embedding may not be empty'] : []),
  ];
  return { ...stats, problems };
}

function print(table, t) {
  if (!t) return console.log(`${table}: does not exist`);
  console.log(
    `${table}: ${t.rows} rows from ${t.documents} documents` +
      (t.rows ? `, written ${t.first} to ${t.last}` : ''),
  );
  console.log(t.problems.length ? `  wrong shape: ${t.problems.join('; ')}` : '  right shape');
}

/** Rename a table together with its indexes, so the new table can use the names. */
async function renameStatements(from, to) {
  const indexes = await run(
    `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = '${from}'`,
  );
  return [
    `ALTER TABLE ${from} RENAME TO ${to}`,
    ...indexes
      .map((i) => i.indexname)
      .filter((name) => name.startsWith(from))
      .map((name) => `ALTER INDEX "${name}" RENAME TO "${to}${name.slice(from.length)}"`),
  ];
}

function refuse(message) {
  console.error(`REFUSING: ${message}`);
  process.exit(1);
}

async function main() {
  const current = await describe(TABLE);
  const aside = await describe(ASIDE);
  print(TABLE, current);
  print(ASIDE, aside);
  const oldShape = Boolean(current && current.problems.length);

  if (UNDO) {
    if (!aside) refuse(`there is no ${ASIDE} to put back`);
    if (oldShape) refuse(`${TABLE} is not the table this script made; not dropping it`);
    await sql.transaction(
      [
        ...(current ? [`DROP TABLE ${TABLE}`] : []),
        ...(await renameStatements(ASIDE, TABLE)),
      ].map(run),
    );
    print(TABLE, await describe(TABLE));
    console.log('OK: the old table is back.');
    return;
  }

  if (oldShape && aside) refuse(`${ASIDE} already exists; nothing was changed`);
  console.log(
    oldShape
      ? `setup: rename ${TABLE} to ${ASIDE} (keeps its ${current.rows} rows), then create an empty ${TABLE}`
      : current
        ? 'setup: nothing to change except indexes that may be missing'
        : `setup: create ${TABLE}`,
  );
  if (PREVIEW) return console.log('Preview only: nothing was changed.');

  await sql.transaction(
    [...(oldShape ? await renameStatements(TABLE, ASIDE) : []), ...SETUP].map(run),
  );
  const after = await describe(TABLE);
  print(TABLE, after);
  if (!after || after.problems.length) throw new Error(`${TABLE} still has the wrong shape`);
  console.log('OK: the table is ready for the lesson text.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
