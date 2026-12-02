/**
 * AS-232: retrieveChunks / ready-cache / RRF channel label (AS-230 rag-01..08
 * survived because rag-retrieve.test.ts never called retrieveChunks). Mocked
 * Neon client and embedder; no live database, no network.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://placeholder.example.test/as232';
  return {
    embed: null as number[] | null,
    readyRows: [{ ok: 1 }] as Array<{ ok: number }>,
    queryRows: [] as Array<Record<string, unknown>>,
    throwQuery: false,
    readyCalls: 0,
    queryCalls: 0,
    lastValues: [] as unknown[],
    lastSql: '',
  };
});

vi.mock('@neondatabase/serverless', () => ({
  neon: () => {
    return (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = Array.from(strings).join('?');
      if (/SELECT 1 AS ok/.test(text)) {
        st.readyCalls += 1;
        return Promise.resolve(st.readyRows);
      }
      st.queryCalls += 1;
      st.lastSql = text;
      st.lastValues = values;
      if (st.throwQuery) return Promise.reject(new Error('query fail'));
      return Promise.resolve(st.queryRows);
    };
  },
}));

vi.mock('@/lib/rag-embed', () => ({
  embedQuery: async () => st.embed,
}));

import { resetRagReadyCache, retrieveChunks } from './rag-retrieve';

const ROW = {
  id: 'lesson:limits:en:0',
  text: 'A limit describes the value a function approaches.',
  heading: 'Limits',
  source_type: 'lesson',
  source_doc_id: 'limits',
  concept_id: 'limits',
  title: 'Limits',
  score: 1,
};

describe('retrieveChunks (AS-232 retrieve/RRF)', () => {
  afterAll(() => {
    delete process.env.DATABASE_URL;
  });
  beforeEach(() => {
    resetRagReadyCache();
    st.embed = null;
    st.readyRows = [{ ok: 1 }];
    st.queryRows = [ROW];
    st.throwQuery = false;
    st.readyCalls = 0;
    st.queryCalls = 0;
    st.lastValues = [];
    st.lastSql = '';
  });

  it('returns no rows when the corpus ready-probe is empty (and does not query hybrid/lexical SQL)', async () => {
    st.readyRows = [];
    const out = await retrieveChunks({ query: 'what is a limit?' });
    expect(out).toEqual([]);
    expect(st.readyCalls).toBe(1);
    expect(st.queryCalls).toBe(0);
  });

  it('reuses a negative ready cache within the TTL and does not re-probe', async () => {
    st.readyRows = [];
    expect(await retrieveChunks({ query: 'what is a limit?' })).toEqual([]);
    expect(st.readyCalls).toBe(1);
    st.readyRows = [{ ok: 1 }];
    expect(await retrieveChunks({ query: 'what is a limit?' })).toEqual([]);
    expect(st.readyCalls).toBe(1);
  });

  it('uses DEFAULT_TOP_K = 6 when topK is omitted and returns hybrid chunks when embeddings exist', async () => {
    st.embed = [0.1, 0.2, 0.3];
    const out = await retrieveChunks({ query: 'what is a limit?' });
    expect(out).toHaveLength(1);
    expect(out[0]!.channel).toBe('hybrid');
    expect(out[0]!.id).toBe(ROW.id);
    // neon interpolates LIMIT ${topK}; the last numeric value in the fused query is topK
    const nums = st.lastValues.filter((v) => typeof v === 'number');
    expect(nums).toContain(6);
    expect(st.lastSql).toMatch(/LIMIT/i);
  });

  it('labels lexical-only rows as lexical when embeddings are unavailable', async () => {
    st.embed = null;
    const out = await retrieveChunks({ query: 'what is a limit?' });
    expect(out).toHaveLength(1);
    expect(out[0]!.channel).toBe('lexical');
  });

  it('returns an empty array when the retrieve query throws (never throws)', async () => {
    st.throwQuery = true;
    await expect(retrieveChunks({ query: 'what is a limit?' })).resolves.toEqual([]);
  });
});
