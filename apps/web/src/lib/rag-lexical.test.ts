import { describe, expect, it } from 'vitest';
import { buildLexQuery, LEX_MAX_GROUPS } from './rag-lexical';

describe('buildLexQuery (AS-46 OR lexical channel)', () => {
  it('ORs content words and drops English stopwords', () => {
    const q = buildLexQuery('How do I find the absolute max and min of a function on a closed interval?', 'en');
    expect(q.groups).toEqual(["'absolute'", "'max'", "'min'", "'function'", "'closed'", "'interval'"]);
    expect(q.tsquery).toBe("'absolute' | 'max' | 'min' | 'function' | 'closed' | 'interval'");
    expect(q.tsquery).not.toMatch(/&/);
  });

  it('drops Hebrew stopwords and adds the clitic-stripped form in the same group', () => {
    const q = buildLexQuery('מתי משתמשים בכלל השרשרת ומתי בכלל המכפלה?', 'he');
    expect(q.groups).toEqual([
      "'משתמשים' | 'שתמשים'",
      "'בכלל' | 'כלל'",
      "'השרשרת' | 'שרשרת'",
      "'המכפלה' | 'מכפלה'",
    ]);
    expect(q.tsquery).toBe("('משתמשים' | 'שתמשים') | ('בכלל' | 'כלל') | ('השרשרת' | 'שרשרת') | ('המכפלה' | 'מכפלה')");
  });

  it('strips tsquery operators, quotes and backslashes (injection-safe lexemes)', () => {
    const q = buildLexQuery("x' & !y | (z) <-> w:* \\ ' OR 1=1; DROP TABLE kg_chunks --", 'en');
    for (const g of q.groups) expect(g).toMatch(/^'[\p{L}\p{N}]+'( \| '[\p{L}\p{N}]+')*$/u);
    expect(q.tsquery).not.toMatch(/[&!<>:\\;-]/);
    expect(q.groups).toContain("'drop'");
  });

  it('returns an empty query when only stopwords / punctuation remain', () => {
    expect(buildLexQuery('what is the?', 'en')).toEqual({ groups: [], tsquery: '' });
    expect(buildLexQuery('מה זה?', 'he')).toEqual({ groups: [], tsquery: '' });
    expect(buildLexQuery('', 'he')).toEqual({ groups: [], tsquery: '' });
  });

  it('keeps "mean", which is a topic in statistics', () => {
    expect(buildLexQuery('What is the mean?', 'en').groups).toEqual(["'mean'"]);
  });

  it('ignores Hebrew vowel points and splits on a maqaf', () => {
    expect(buildLexQuery('נִגְזֶרֶת', 'he').groups).toEqual(["'נגזרת'"]);
    expect(buildLexQuery('דו־ממדי', 'he').groups).toEqual(["'דו'", "'ממדי' | 'מדי'"]);
  });

  it('dedupes and caps the number of groups', () => {
    const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    expect(buildLexQuery(`${words} word0 word1`, 'en').groups).toHaveLength(LEX_MAX_GROUPS);
    expect(buildLexQuery('limit limit Limit', 'en').groups).toEqual(["'limit'"]);
  });
});
