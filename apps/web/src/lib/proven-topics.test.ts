import { describe, expect, it } from 'vitest';
import { getFrontier } from './plan-pacing';
import { provenTopics, type ProofAnswer } from './proven-topics';

const GOAL = 'bagrut_math_5';
const NOW = new Date('2026-12-30T12:00:00Z');
const TOPIC = 'derivatives_rules';
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
let minute = 0;
const answer = (over: Partial<ProofAnswer> = {}): ProofAnswer => ({
  conceptId: TOPIC,
  at: daysAgo(1 - minute++ / 1440),
  alone: true,
  easy: false,
  weekly: false,
  ...over,
});
const times = (n: number, over: Partial<ProofAnswer> = {}) =>
  Array.from({ length: n }, () => answer(over));
const proven = (answers: ProofAnswer[]) => Object.keys(provenTopics(GOAL, answers, NOW).scores);
const wrong = { alone: false };

describe('provenTopics', () => {
  it('counts three right answers alone, not two', () => {
    expect(getFrontier(GOAL)!.core.map((c) => c.id)).toContain(TOPIC);
    expect(proven(times(3))).toEqual([TOPIC]);
    expect(proven(times(2))).toEqual([]);
    expect(proven([])).toEqual([]);
  });

  it('allows one miss in five, not one in four', () => {
    expect(proven([answer(wrong), ...times(4)])).toEqual([TOPIC]);
    expect(proven([answer(wrong), ...times(3)])).toEqual([]);
  });

  it('looks at the latest five, so a topic can be won back and lost', () => {
    expect(proven([...times(6, wrong), ...times(5)])).toEqual([TOPIC]);
    expect(proven([...times(6), ...times(2, wrong)])).toEqual([]);
  });

  it('wants more than warm-up questions', () => {
    expect(proven(times(5, { easy: true }))).toEqual([]);
    expect(proven([...times(4, { easy: true }), answer()])).toEqual([TOPIC]);
  });

  it('counts a weekly test that asked only one question, unless another answer was wrong', () => {
    expect(proven([answer({ weekly: true })])).toEqual([TOPIC]);
    expect(proven([answer({ weekly: true }), answer(wrong)])).toEqual([]);
  });

  it('counts the days from the last answer that proves it, not from a later mistake', () => {
    const answers = [...times(4, { at: daysAgo(20) }), answer({ ...wrong, at: daysAgo(0) })];
    expect(provenTopics(GOAL, answers, NOW).days[TOPIC]).toBeCloseTo(20, 5);
  });
});
