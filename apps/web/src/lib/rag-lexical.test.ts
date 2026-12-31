import { describe, expect, it } from 'vitest';
import { buildLexQuery, groupMatches, LEX_MAX_GROUPS } from './rag-lexical';

const finds = (query: string, lang: 'he' | 'en', word: string) =>
  buildLexQuery(query, lang).groups.some((g) => groupMatches(g, word));

describe('search words from a question', () => {
  it('drops filler words and keeps one group per content word', () => {
    const q = buildLexQuery('How do I find the absolute max of a function on an interval?', 'en');
    expect(q.groups.map((g) => g.split(' | ')[0])).toEqual([
      "'absolute'", "'max'", "'function'", "'interval'",
    ]);
    expect(q.tsquery).toBe(q.groups.map((g) => `(${g})`).join(' | '));
  });

  it.each([
    ['גבול', 'הגבול'],
    ['גבול', 'בגבולות'],
    ['הגבולות', 'גבול'],
    ['בכלל', 'כלל'],
    ['השרשרת', 'שרשרת'],
    ['פונקציה', 'לפונקציות'],
    ['נִגְזֶרֶת', 'הנגזרת'],
    ['גוזרים', 'נגזרת'],
    ['סיכוי', 'הסתברות'],
  ])('Hebrew: %s finds %s', (asked, written) => {
    expect(finds(asked, 'he', written)).toBe(true);
  });

  it.each([
    ['integrate', 'integral'],
    ['limits', 'limit'],
    ['differentiating', 'derivatives'],
  ])('English: %s finds %s', (asked, written) => {
    expect(finds(asked, 'en', written)).toBe(true);
  });

  it('a short Hebrew word does not match every word that starts like it', () => {
    expect(finds('ישר', 'he', 'ישרים')).toBe(true);
    expect(finds('ישר', 'he', 'ישראל')).toBe(false);
  });

  it('carries none of the student’s operators, quotes or backslashes', () => {
    const q = buildLexQuery("x' & !y | (z) <-> w:* \\ ' OR 1=1; DROP TABLE kg_chunks --", 'en');
    for (const g of q.groups) {
      expect(g).toMatch(/^'[\p{L}\p{N}]+'(:\*)?( \| '[\p{L}\p{N}]+'(:\*)?)*$/u);
    }
    expect(q.groups.some((g) => g.startsWith("'drop'"))).toBe(true);
  });

  it('is empty when only filler or punctuation remains', () => {
    for (const [text, lang] of [['what is the?', 'en'], ['מה זה?', 'he'], ['', 'he']] as const) {
      expect(buildLexQuery(text, lang)).toEqual({ groups: [], tsquery: '' });
    }
  });

  it('keeps "mean", which is a topic in statistics', () => {
    expect(finds('What is the mean?', 'en', 'mean')).toBe(true);
  });

  it('splits on a maqaf, and caps and dedupes the words', () => {
    expect(buildLexQuery('דו־ממדי', 'he').groups).toHaveLength(2);
    const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    expect(buildLexQuery(words, 'en').groups).toHaveLength(LEX_MAX_GROUPS);
    expect(buildLexQuery('limit limit Limit', 'en').groups).toHaveLength(1);
  });
});
