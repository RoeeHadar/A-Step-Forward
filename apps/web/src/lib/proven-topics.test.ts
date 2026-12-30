import { describe, expect, it } from 'vitest';
import { getFrontier } from './plan-pacing';
import { provenTopics } from './proven-topics';
import { computeReadiness } from './readiness';
import type { AnswerRecord } from './student-picture';

const GOAL = 'bagrut_math_5';
const NOW = new Date('2026-12-30T12:00:00Z');
const TOPIC = 'derivatives_rules';
let minute = 0;
const answer = (over: Partial<AnswerRecord> = {}): AnswerRecord => ({
  conceptId: TOPIC,
  correct: true,
  at: new Date(NOW.getTime() - 86_400_000 + 60_000 * minute++).toISOString(),
  source: 'practice',
  questionId: null,
  hintsUsed: 0,
  gaveUp: false,
  difficulty: 'medium',
  ...over,
});
const times = (n: number, over: Partial<AnswerRecord> = {}) =>
  Array.from({ length: n }, () => answer(over));
const proven = (answers: AnswerRecord[], mastery: Record<string, number> = {}) =>
  Object.keys(provenTopics(GOAL, answers, mastery, NOW).scores);

describe('provenTopics', () => {
  it('the topic used here belongs to the goal', () => {
    expect(getFrontier(GOAL)!.core.map((c) => c.id)).toContain(TOPIC);
  });

  it('counts three right answers alone, though the stored average is 0.75', () => {
    expect(proven(times(3), { [TOPIC]: 0.75 })).toEqual([TOPIC]);
    expect(proven(times(2), { [TOPIC]: 0.75 })).toEqual([]);
  });

  it('does not count a sign-up guess, however high', () => {
    expect(proven([], { [TOPIC]: 0.9 })).toEqual([]);
    expect(proven(times(1), { [TOPIC]: 0.825 })).toEqual([]);
  });

  it('allows one miss in five, not one in four', () => {
    expect(proven([answer({ correct: false }), ...times(4)])).toEqual([TOPIC]);
    expect(proven([answer({ correct: false }), ...times(3)])).toEqual([]);
  });

  it('looks at the latest five, so a topic can be won back and lost', () => {
    expect(proven([...times(6, { correct: false }), ...times(5)])).toEqual([TOPIC]);
    expect(proven([...times(6), ...times(2, { correct: false })])).toEqual([]);
  });

  it('does not count an answer that needed a hint or the solution', () => {
    expect(proven([...times(2), answer({ hintsUsed: 1 })])).toEqual([]);
    expect(proven([...times(2), answer({ correct: false, gaveUp: true, hintsUsed: null })])).toEqual(
      [],
    );
  });

  it('skips old practice answers that do not say whether a hint was used', () => {
    expect(proven(times(5, { hintsUsed: null }))).toEqual([]);
  });

  it('wants more than warm-up questions', () => {
    expect(proven(times(5, { difficulty: 'easy' }))).toEqual([]);
    expect(proven([...times(4, { difficulty: 'easy' }), answer({ difficulty: 'hard' })])).toEqual([
      TOPIC,
    ]);
  });

  it('counts a good weekly test that asked only one question on the topic', () => {
    const test = answer({ source: 'test', hintsUsed: null, difficulty: null });
    expect(proven([test], { [TOPIC]: 1 })).toEqual([TOPIC]);
    expect(proven([{ ...test, correct: false }], { [TOPIC]: 0.9 })).toEqual([]);
  });

  it('gives the days since the last answer', () => {
    const at = new Date(NOW.getTime() - 20 * 86_400_000).toISOString();
    expect(provenTopics(GOAL, times(3, { at }), {}, NOW).days[TOPIC]).toBeCloseTo(20, 5);
  });

  it('moves readiness off 0 for perfect practice, and back to 0 for guesses alone', () => {
    const core = getFrontier(GOAL)!.core.map((c) => c.id);
    const share = (answers: AnswerRecord[], stored: number) =>
      computeReadiness({
        goalKey: GOAL,
        masteryScores: provenTopics(
          GOAL,
          answers,
          Object.fromEntries(core.map((id) => [id, stored])),
          NOW,
        ).scores,
      })!.critical_coverage;
    expect(share(core.flatMap((conceptId) => times(3, { conceptId })), 0.75)).toBe(1);
    expect(share([], 0.9)).toBe(0);
  });
});
