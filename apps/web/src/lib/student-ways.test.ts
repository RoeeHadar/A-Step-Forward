import { describe, expect, it } from 'vitest';
import { leadingWay, rankWays, WAYS, type Way, type WayEvidence } from './student-ways';

const DAY = 86_400_000;
let clock = 0;
const answer = (way: Way, right: boolean, extra: Partial<WayEvidence> = {}): WayEvidence => ({
  about: 'solve',
  way,
  conceptId: 'x',
  at: new Date(Date.UTC(2026, 0, 1) + DAY * clock++).toISOString(),
  right,
  source: 'practice',
  ...extra,
});
const many = (way: Way, right: number, wrong: number) => [
  ...Array.from({ length: right }, () => answer(way, true)),
  ...Array.from({ length: wrong }, () => answer(way, false)),
];
const said = (way: Way, right: boolean) => answer(way, right, { source: 'said', about: 'understand' });

describe('rankWays', () => {
  it('claims nothing about a student we know nothing about', () => {
    expect(rankWays([], 'solve')).toEqual({ sure: 'none', main: null, second: null, byWay: {} });
  });

  it('starts from what the student said, only as a guess', () => {
    const r = rankWays([said('drawing', true), said('numbers', false)], 'understand');
    expect(r).toMatchObject({ sure: 'guess', main: 'drawing', second: null });
    expect(r.byWay.drawing).toMatchObject({ answers: 0, right: 0 });
    expect(r.byWay.drawing!.percent).toBeGreaterThan(r.byWay.numbers!.percent);
  });

  it('lets answers overrule what the student said', () => {
    const r = rankWays(
      [said('drawing', true), ...many('drawing', 1, 7), ...many('graph', 9, 1)].map((e) => ({
        ...e,
        about: 'understand' as const,
      })),
      'understand',
    );
    expect(r.main).toBe('graph');
  });

  it('does not call a way the best because it is the only one that was tried and failed', () => {
    const r = rankWays(many('words', 0, 2), 'solve');
    expect(r).toMatchObject({ sure: 'none', main: null });
    expect(r.byWay.words).toMatchObject({ answers: 2, right: 0 });
  });

  it('is only a guess after one good answer, and never sure without others to compare with', () => {
    expect(rankWays(many('graph', 1, 0), 'solve')).toMatchObject({ sure: 'guess', main: 'graph' });
    expect(rankWays(many('graph', 30, 0), 'solve')).toMatchObject({ sure: 'guess', main: 'graph' });
  });

  it('grows surer as the same difference holds over more answers', () => {
    const at = (n: number) =>
      rankWays([...many('graph', 9 * n, n), ...many('numbers', 5 * n, 5 * n)], 'solve').sure;
    expect([at(1), at(4)]).toEqual(['likely', 'known']);
  });

  it('keeps understanding and solving apart', () => {
    const all = [...many('graph', 5, 0), said('words', true)];
    expect(rankWays(all, 'solve').main).toBe('graph');
    expect(rankWays(all, 'understand').main).toBe('words');
  });

  it('counts the latest answers, so a student can change', () => {
    const old = [...many('graph', 100, 0), ...many('numbers', 0, 100)];
    const recent = [...many('graph', 20, 80), ...many('numbers', 80, 20)];
    expect(rankWays([...recent, ...old], 'solve').main).toBe('numbers');
  });

  it('finds the real best way more often with more answers, and is seldom sure of a difference that is not there', () => {
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const run = (answers: number, chance: (w: Way) => number) => {
      let found = 0;
      let known = 0;
      let likely = 0;
      for (let i = 0; i < 300; i++) {
        const r = rankWays(
          Array.from({ length: answers }, () => {
            const way = WAYS[Math.floor(random() * WAYS.length)]!;
            return answer(way, random() < chance(way));
          }),
          'solve',
        );
        if (r.main === 'drawing') found++;
        if (r.sure === 'known') known++;
        if (r.sure === 'likely') likely++;
      }
      return { found: found / 300, known: known / 300, likely: likely / 300 };
    };
    const real = (w: Way) => (w === 'drawing' ? 0.85 : 0.55);
    const [few, some, lots] = [10, 50, 200].map((n) => run(n, real));
    expect(some!.found).toBeGreaterThan(few!.found + 0.1);
    expect(lots!.found).toBeGreaterThan(0.95);
    expect(lots!.known).toBeGreaterThan(0.7);
    const same = run(200, () => 0.6);
    expect(same.known).toBeLessThan(0.07);
    expect(same.likely).toBeLessThan(0.2);
  });
});

describe('leadingWay', () => {
  const guess = rankWays(many('graph', 4, 0), 'solve');
  const none = rankWays([], 'understand');
  const teacher = { way: 'words' as const, reason: 'seen in class', at: '2026-12-31T00:00:00Z', agrees: null };
  it('puts the teacher first, then how they understand, and does not guess from solving', () => {
    expect(leadingWay({ understand: guess, solve: none, teacher })).toBe('words');
    expect(leadingWay({ understand: guess, solve: none, teacher: null })).toBe('graph');
    expect(leadingWay({ understand: none, solve: guess, teacher: null })).toBeNull();
  });
});
