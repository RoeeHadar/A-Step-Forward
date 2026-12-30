/**
 * Finds the authored lesson passages (kg_chunks) that fit a student's question.
 *
 * Word search   : any word of the question, in any of its forms (rag-lexical.ts);
 *                 rare words count more than common ones.
 * Lesson weight : its name matches, it is the topic at hand, and it is the
 *                 student's own version (rag-lesson-weights.ts).
 * Meaning search: pgvector cosine, only once passages have embeddings. None do
 *                 since NVIDIA retired nv-embedqa-e5-v5 (Dec 2026).
 *
 * Searches in the language of the question.
 */
import 'server-only';
import { neon } from '@neondatabase/serverless';
import { logger } from '@/lib/logger';
import { embedQuery } from '@/lib/rag-embed';
import { buildLexQuery, groupMatches, LEX_WEIGHT_HYBRID } from '@/lib/rag-lexical';
import { topicKey, weighLessons, type LessonWeight, type SearchTopics } from '@/lib/rag-lesson-weights';
import { isConceptInLessonIndex } from '@/lib/lesson-index';
import { stripVariantSuffix } from '@/lib/lesson-concept-resolve';
import { ownLessons, type StudentTrack } from '@/lib/lesson-scope';

const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

const RRF_K = 60;
const DEFAULT_TOP_K = 6;
const CANDIDATES = 40;
/** Passages from one lesson; more would push out the second-best lesson. */
const MAX_PER_LESSON = 2;

export type RagLang = 'en' | 'he';

export interface RagChunk {
  id: string;
  text: string;
  heading: string | null;
  sourceType: string;
  sourceDocId: string;
  conceptId: string | null;
  title: string | null;
  score: number;
  channel: 'hybrid' | 'lexical';
  /** From a lesson that is not one of the student's own (another level or exam). */
  notOwn: boolean;
  /** The question's words, as groupMatches() takes them; excerptOf() looks for them. */
  words: string[];
}

export interface RetrieveOptions {
  query: string;
  lang?: RagLang;
  topK?: number;
  /** What the student studies for: their own lessons go first. */
  student?: StudentTrack | null;
  topics?: SearchTopics;
}

const HEBREW_RE = /[\u0590-\u05FF]/;
export function detectLang(text: string): RagLang {
  return HEBREW_RE.test(text) ? 'he' : 'en';
}

interface Row {
  id: string;
  text: string;
  heading: string | null;
  source_type: string;
  source_doc_id: string;
  concept_id: string | null;
  title: string | null;
  score: number;
}

function toChunk(
  r: Row,
  channel: RagChunk['channel'],
  words: string[],
  own: Set<string> | null,
): RagChunk {
  const topic = stripVariantSuffix(r.source_doc_id);
  return {
    id: r.id,
    text: r.text,
    heading: r.heading,
    sourceType: r.source_type,
    sourceDocId: r.source_doc_id,
    // Level versions have no topic of their own: limits_5pt is cited as limits.
    conceptId:
      r.concept_id ??
      (topic !== r.source_doc_id && isConceptInLessonIndex(topic) ? topic : null),
    title: r.title,
    score: Number(r.score),
    channel,
    notOwn: own !== null && !own.has(r.source_doc_id),
    words,
  };
}

/**
 * Cheap, cached readiness probe. RAG ships flag-ON, but a target DB may not have
 * the corpus ingested yet (e.g. prod before the ingest workflow runs). Without
 * this, every eligible turn would pay an embedding API call + a failing hybrid
 * query for nothing. We memoize a "does kg_chunks have any rows?" check per
 * process: a positive result is sticky for the instance lifetime; a negative is
 * re-probed on a short TTL, so retrieval stays a true no-op until ingestion
 * lands and then auto-enables within one TTL — no redeploy needed.
 */
const READY_TTL_MS = 5 * 60 * 1000;
let hasEmbeddings = false;
let readyCache: boolean | null = null;
let readyCheckedAt = 0;

async function ragCorpusReady(): Promise<boolean> {
  if (!sql) return false;
  if (readyCache === true) return true;
  const now = Date.now();
  if (readyCache === false && now - readyCheckedAt < READY_TTL_MS) return false;
  try {
    const rows = (await sql`
      SELECT EXISTS (SELECT 1 FROM kg_chunks WHERE embedding IS NOT NULL) AS embedded
      FROM kg_chunks LIMIT 1`) as Array<{ embedded: boolean }>;
    readyCache = rows.length > 0;
    hasEmbeddings = rows[0]?.embedded === true;
  } catch {
    // Table missing / not migrated yet → treat as not ready (no log spam).
    readyCache = false;
  }
  readyCheckedAt = now;
  return readyCache;
}

/** Test-only: reset the memoized readiness probe. */
export function resetRagReadyCache(): void {
  readyCache = null;
  readyCheckedAt = 0;
}

/** Retrieve the most relevant authored chunks for a query. Never throws. */
export async function retrieveChunks(opts: RetrieveOptions): Promise<RagChunk[]> {
  const query = (opts.query ?? '').trim();
  if (!sql || !query) return [];
  if (!(await ragCorpusReady())) return [];
  const lang = opts.lang ?? detectLang(query);
  const { groups } = buildLexQuery(query, lang);
  const lessons = weighLessons(groups, lang, opts.student, opts.topics);
  const topical = Boolean(opts.topics?.open || opts.topics?.question?.length);
  const vec = hasEmbeddings ? await embedQuery(query) : null;
  // Nothing to look for: no passages rather than random ones.
  if (groups.length === 0 && !topical && !vec) return [];

  try {
    const [words, meaning] = await Promise.all([
      searchByWords(groups, lang, lessons),
      vec ? searchByMeaning(vec, lang) : Promise.resolve([] as Row[]),
    ]);
    const ranked = vec ? fuse(words, meaning, lessons) : words;
    const own = ownLessons(opts.student);
    return pickVaried(ranked, opts.topK ?? DEFAULT_TOP_K).map((r) =>
      toChunk(r, vec ? 'hybrid' : 'lexical', groups, own),
    );
  } catch (err) {
    logger.error('rag-retrieve: query failed', { err: String(err) });
    return [];
  }
}

/**
 * Each word of the question is worth more the fewer passages hold it. A lesson
 * with a topic bonus takes part even when none of its passages holds a word:
 * "I don't get it" on the limits page is about limits.
 */
async function searchByWords(
  groups: string[],
  lang: RagLang,
  lessons: LessonWeight[],
): Promise<Row[]> {
  const used = lessons.filter((l) => l.factor > 0);
  const always = used.filter((l) => l.topic).map((l) => l.id);
  return (await sql!`
    WITH word AS (
      SELECT q, ord FROM unnest(${groups}::text[]) WITH ORDINALITY AS t(q, ord)
    ),
    hit AS (
      SELECT w.ord, k.id, k.source_doc_id
      FROM word w JOIN kg_chunks k ON k.lang = ${lang} AND k.tsv @@ to_tsquery('simple', w.q)
    ),
    worth AS (SELECT ord, ln(1 + 5000.0 / count(*)) AS w FROM hit GROUP BY ord),
    found AS (
      SELECT id, source_doc_id, sum(w) AS words FROM hit JOIN worth USING (ord) GROUP BY 1, 2
      UNION ALL
      SELECT id, source_doc_id, 0 FROM kg_chunks
      WHERE lang = ${lang} AND source_doc_id = ANY(${always}::text[])
        AND id NOT IN (SELECT id FROM hit)
    ),
    best AS (
      SELECT f.id, (f.words + l.bonus) * l.factor AS score
      FROM found f
      JOIN unnest(${used.map((l) => l.id)}::text[], ${used.map((l) => l.bonus)}::float8[],
                  ${used.map((l) => l.factor)}::float8[]) AS l(doc, bonus, factor)
        ON l.doc = f.source_doc_id
      ORDER BY score DESC, f.id
      LIMIT ${CANDIDATES}
    )
    SELECT k.id, k.text, k.heading, k.source_type, k.source_doc_id, k.concept_id,
           k.provenance->>'title' AS title, b.score
    FROM best b JOIN kg_chunks k ON k.id = b.id
    ORDER BY b.score DESC, k.ordinal
  `) as Row[];
}

async function searchByMeaning(vec: number[], lang: RagLang): Promise<Row[]> {
  const v = `[${vec.join(',')}]`;
  return (await sql!`
    SELECT id, text, heading, source_type, source_doc_id, concept_id,
           provenance->>'title' AS title, 1 - (embedding <=> ${v}::vector) AS score
    FROM kg_chunks
    WHERE lang = ${lang} AND embedding IS NOT NULL
    ORDER BY embedding <=> ${v}::vector
    LIMIT ${CANDIDATES}
  `) as Row[];
}

/** Reciprocal rank fusion. The student's level counts in both lists. */
function fuse(words: Row[], meaning: Row[], lessons: LessonWeight[]): Row[] {
  const factor = new Map(lessons.map((l) => [l.id, l.factor]));
  const byId = new Map<string, Row>();
  const add = (row: Row, rank: number, weight: number) => {
    const score = weight / (RRF_K + rank + 1) + (byId.get(row.id)?.score ?? 0);
    byId.set(row.id, { ...row, score });
  };
  words.forEach((r, i) => add(r, i, LEX_WEIGHT_HYBRID));
  meaning.forEach((r, i) => {
    const f = factor.get(r.source_doc_id) ?? 1;
    if (f > 0) add(r, i, f);
  });
  return [...byId.values()].sort((a, b) => b.score - a.score);
}

/** The best passages, a few per lesson and from one version of each topic. */
function pickVaried(rows: Row[], topK: number): Row[] {
  const versionOf = new Map<string, string>();
  const perLesson = new Map<string, number>();
  const picked: Row[] = [];
  for (const row of rows) {
    const doc = row.source_doc_id;
    const topic = topicKey(doc);
    if (!versionOf.has(topic)) versionOf.set(topic, doc);
    const n = perLesson.get(doc) ?? 0;
    if (versionOf.get(topic) !== doc || n >= MAX_PER_LESSON) continue;
    perLesson.set(doc, n + 1);
    picked.push(row);
    if (picked.length === topK) break;
  }
  return picked;
}

/** Cut at the end of a sentence or line, never inside a formula. */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. '), cut.lastIndexOf('? '));
  cut = cut.slice(0, end > max / 2 ? end + 1 : Math.max(cut.lastIndexOf(' '), 1));
  if ((cut.match(/\$/g) ?? []).length % 2 === 1) cut = cut.slice(0, cut.lastIndexOf('$'));
  // An opened $$ block leaves its first $ behind.
  if ((cut.match(/\$\$/g) ?? []).length % 2 === 1) cut = cut.slice(0, cut.lastIndexOf('$$'));
  return `${cut.trimEnd()}…`;
}

/** The part of a passage that answers the question, at most `max` characters. */
export function excerptOf(chunk: Pick<RagChunk, 'text' | 'words'>, max: number): string {
  // Every passage starts with "lesson — section", which the label already says.
  const body = chunk.text.replace(/^[^\n]*\n\n/, '').trim();
  if (body.length <= max) return body;
  const parts = body.split(/\n{2,}/);
  let start = 0;
  let most = -1;
  parts.forEach((_, i) => {
    const seen = cutText(parts.slice(i).join('\n\n'), max);
    const found = chunk.words.filter((w) => groupMatches(w, seen)).length;
    if (found > most) [most, start] = [found, i];
  });
  return cutText(parts.slice(start).join('\n\n'), max);
}

/** What the passage is called in the prompt, and whether it is the student's own. */
export function chunkLabel(chunk: RagChunk): string {
  const name = [chunk.title, chunk.heading].filter(Boolean).join(' — ') || chunk.sourceDocId;
  const id = chunk.conceptId ? ` · concept:${chunk.conceptId}` : '';
  return `${name}${id}${chunk.notOwn ? ' · NOT in this student’s own material' : ''}`;
}
