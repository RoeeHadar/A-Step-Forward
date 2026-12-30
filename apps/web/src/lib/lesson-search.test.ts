/**
 * Does a student's question bring up the right lesson, in the version for their
 * level? Every lesson file is loaded into a real (in-process) Postgres by the
 * real script, and the real retrieveChunks() is asked made-up questions from
 * evals/retrieval/lesson-search/questions.json (see the README there).
 * The AI topic classifier is off, as when the provider is down; the tutor
 * usually has it, so live results can be better than these, not worse.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite-pgvector';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runRepoScript, serveAsNeon, TEST_URL, type NeonTestServer } from '@/test-utils/neon-server';
import { resolveConceptsTiered } from './concept-resolver';
import { ownLessons } from './lesson-scope';
import type { RagChunk } from './rag-retrieve';

interface Case {
  set: 'dev' | 'test' | 'final' | 'follow_up' | 'other_topic';
  goal: string;
  lang: 'he' | 'en';
  q: string;
  /** Lessons that answer it, without their level ending. */
  topics: string[];
  /** The lesson the student has open. */
  open?: string;
}

const QUESTIONS = path.resolve(
  __dirname,
  '../../../../evals/retrieval/lesson-search/questions.json',
);
const cases = JSON.parse(fs.readFileSync(QUESTIONS, 'utf8')) as Case[];
const withoutLevel = (id: string) => id.replace(/__?(3pt|4pt|5pt|uni)$/, '');

const db = new PGlite({ extensions: { vector, pg_trgm } });
let server: NeonTestServer;
let retrieveChunks: typeof import('./rag-retrieve').retrieveChunks;
const track = (goal: string) => ({ goalKeys: [goal], pointsGroup: null });

const ask = (c: Case) =>
  retrieveChunks({
    query: c.q,
    topK: 4,
    student: track(c.goal),
    topics: {
      question: resolveConceptsTiered(c.q, [c.goal === 'bagrut_physics' ? 'physics' : 'math'])
        .concepts.map((k) => k.id),
      open: c.open,
    },
  });

beforeAll(async () => {
  await db.exec('CREATE EXTENSION vector; CREATE EXTENSION pg_trgm;');
  server = await serveAsNeon(db);
  for (const [name, ...args] of [
    ['apply-rag-schema.mjs', '--force'],
    ['rag-ingest.mjs', '--force', '--no-embeddings'],
  ] as [string, ...string[]][]) {
    const { ok, out } = await runRepoScript(server.endpoint, name, ...args);
    if (!ok) throw new Error(out);
  }
  vi.stubEnv('DATABASE_URL', TEST_URL);
  vi.stubGlobal('fetch', server.fetch);
  vi.resetModules();
  ({ retrieveChunks } = await import('./rag-retrieve'));
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  server.close();
  await db.close();
});

describe('the lesson search, on made-up questions', () => {
  // Floors: a little under what was measured on Dec 30, 2026 (evals README).
  it.each([
    { set: 'dev', right: 37, own: 35, passagesNotOwn: 12 },
    { set: 'test', right: 37, own: 34, passagesNotOwn: 20 },
    { set: 'final', right: 31, own: 29, passagesNotOwn: 18 },
    { set: 'follow_up', right: 8, own: 8, passagesNotOwn: 4 },
    { set: 'other_topic', right: 6, own: 6, passagesNotOwn: 4 },
  ])('$set', async ({ set, right, own, passagesNotOwn }) => {
    const got = { right: 0, own: 0, passagesNotOwn: 0 };
    const missed: string[] = [];
    for (const c of cases.filter((k) => k.set === set)) {
      const found = await ask(c);
      const mine = ownLessons(track(c.goal))!;
      const good = found.filter(
        (f) => c.topics.includes(f.sourceDocId) || c.topics.includes(withoutLevel(f.sourceDocId)),
      );
      if (good.length) got.right += 1;
      if (good.some((f) => mine.has(f.sourceDocId))) got.own += 1;
      else missed.push(`${c.goal}: ${c.q} => ${found.map((f) => f.sourceDocId).join(', ')}`);
      got.passagesNotOwn += found.filter((f) => f.notOwn).length;
    }
    const report = `${JSON.stringify(got)}\n${missed.join('\n')}`;
    expect(got.right, report).toBeGreaterThanOrEqual(right);
    expect(got.own, report).toBeGreaterThanOrEqual(own);
    expect(got.passagesNotOwn, report).toBeLessThanOrEqual(passagesNotOwn);
  }, 60_000);

  it('gives each level its own version of a topic, and never two versions', async () => {
    const ids = (chunks: RagChunk[]) => [...new Set(chunks.map((c) => c.sourceDocId))];
    const forGoal = async (goal: string) =>
      ids(await retrieveChunks({ query: 'איך פותרים משוואה ריבועית?', topK: 4, student: track(goal) }));
    expect(await forGoal('bagrut_math_3')).toContain('equations_quadratic');
    expect(await forGoal('bagrut_math_4')).toContain('equations_quadratic__4pt');
    const five = await forGoal('bagrut_math_5');
    expect(five).toContain('equations_quadratic__5pt');
    expect(five.filter((id) => withoutLevel(id) === 'equations_quadratic')).toHaveLength(1);
    // Nothing known about the student: still one version, not three.
    const unknown = ids(await retrieveChunks({ query: 'איך פותרים משוואה ריבועית?', topK: 4 }));
    expect(unknown.filter((id) => withoutLevel(id) === 'equations_quadratic')).toHaveLength(1);
  });

  it('never gives a 5-unit student the general limits lesson, with its conjugates', async () => {
    for (const query of ['איך כופלים בצמוד בגבול?', 'multiply by the conjugate in a limit']) {
      const found = await retrieveChunks({ query, topK: 6, student: track('bagrut_math_5') });
      expect(found.length).toBeGreaterThan(0);
      expect(found.map((f) => f.sourceDocId)).not.toContain('limits');
    }
  });

  it('a student of maths and physics finds both, as their own', async () => {
    const student = { goalKeys: ['bagrut_math_5', 'bagrut_physics'], pointsGroup: '5pt' };
    for (const [query, lesson] of [
      ['איך מחשבים כוח חיכוך?', 'friction'],
      ['How do I find the area between two curves?', 'areas_between_curves'],
    ] as const) {
      const found = await retrieveChunks({ query, topK: 4, student });
      expect(found[0]).toMatchObject({ sourceDocId: lesson, notOwn: false });
    }
  });

  it('still answers about a topic outside the exams, and says that it is outside', async () => {
    const found = await retrieveChunks({
      query: 'מתי מותר להשתמש בכלל לופיטל?',
      topK: 4,
      student: track('bagrut_math_5'),
    });
    expect(found[0]).toMatchObject({ sourceDocId: 'lhopital_rule', notOwn: true });
  });

  it('cites a level version by its topic', async () => {
    const found = await retrieveChunks({
      query: 'מה זה גבול?',
      topK: 4,
      student: track('bagrut_math_5'),
      topics: { open: 'limits' },
    });
    expect(found.find((f) => f.sourceDocId === 'limits_5pt')?.conceptId).toBe('limits');
  });
});
