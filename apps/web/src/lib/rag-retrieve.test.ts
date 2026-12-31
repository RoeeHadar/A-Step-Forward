import { describe, expect, it } from 'vitest';
import { chunkLabel, detectLang, excerptOf, type RagChunk } from './rag-retrieve';

describe('detectLang', () => {
  it('detects Hebrew from any Hebrew character', () => {
    expect(detectLang('מה זה גבול של פונקציה?')).toBe('he');
    expect(detectLang('What is a limit? גבול')).toBe('he');
  });

  it('defaults to English for Latin/other scripts', () => {
    expect(detectLang('What is the derivative of sin(x)?')).toBe('en');
    expect(detectLang('12345 + f(x)')).toBe('en');
    expect(detectLang('')).toBe('en');
  });
});

describe('what the tutor reads of a passage', () => {
  const words = ["'asymptote' | 'asymptot':*"];
  const long = (n: number) => 'Filler about something else. '.repeat(n);
  const text = (body: string) => ({ text: `Limits — Intro\n\n${body}`, words });

  it('is the whole passage when it fits, without the repeated title', () => {
    expect(excerptOf(text('A limit is a value.'), 400)).toBe('A limit is a value.');
  });

  it('is the part that holds the words of the question', () => {
    const body = `${long(20)}\n\n${long(20)}\n\nThe asymptote is where the graph settles.`;
    const got = excerptOf(text(body), 200);
    expect(got).toContain('The asymptote is');
    expect(got.length).toBeLessThanOrEqual(201);
  });

  it.each([
    ['$', `The asymptote ${long(5)} is $x = ${'1 + '.repeat(60)}1$ here`],
    ['$$', `The asymptote ${long(5)}\n$$\nx = ${'1 + '.repeat(60)}1\n$$\nhere`],
  ])('never ends inside a %s formula', (_mark, body) => {
    for (let max = 170; max < 400; max += 7) {
      const got = excerptOf(text(body), max);
      expect((got.match(/\$/g) ?? []).length % 2, got).toBe(0);
      expect((got.match(/\$\$/g) ?? []).length % 2, got).toBe(0);
    }
  });

  it('says which lesson it is from, and when that is not the student’s own', () => {
    const chunk: RagChunk = {
      id: 'lesson:limits:en:0', text: 'x', heading: 'Intro', sourceType: 'lesson',
      sourceDocId: 'limits', conceptId: 'limits', title: 'Limits', score: 1,
      channel: 'lexical', notOwn: false, words: [],
    };
    expect(chunkLabel(chunk)).toBe('Limits — Intro · concept:limits');
    expect(chunkLabel({ ...chunk, notOwn: true })).toContain('NOT in this student’s own material');
  });
});
