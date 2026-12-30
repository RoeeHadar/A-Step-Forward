import { describe, expect, it } from 'vitest';
import { buildHowToTeachBlock } from './teaching-moves';

describe('how to teach', () => {
  it('covers a new idea, being lost, a mistake, a solution and the close', () => {
    const block = buildHowToTeachBlock({});
    for (const start of ['ask about an idea', 'are lost', 'made a mistake', 'ask for a solution', 'Close with']) {
      expect(block).toContain(start);
    }
  });

  it('says nothing about solving while the answer must stay hidden', () => {
    expect(buildHowToTeachBlock({ hintsOnly: true })).not.toMatch(/solve it|solution/i);
  });

  it('sign-up answers are a starting point, not a rule', () => {
    const block = buildHowToTeachBlock({ tutorMode: 'socratic', preferredStyle: 'practice_first' });
    expect(block).toMatch(/Start from it, and change it when/);
    expect(block).toContain('Dialogue mode: **socratic**');
    expect(block).toContain('A small example first');
  });

  it('attention matters only when it is short', () => {
    expect(buildHowToTeachBlock({ attentionSpanMin: 15 })).toContain('15 minutes');
    expect(buildHowToTeachBlock({ attentionSpanMin: 30 })).not.toContain('minutes');
  });
});
