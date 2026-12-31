import { describe, expect, it } from 'vitest';
import { CHAT_SECTION_PRIORITY, partitionInjectedContext } from './chat-context-builder';
import { WAY_NAMES, WAYS, type Ranking, type StudentWays, type Way } from './student-ways';
import { buildWaysBlock } from './student-ways-prompt';

const rank = (main: Way | null, second: Way | null = null): Ranking => ({
  sure: main ? 'guess' : 'none', main, second, byWay: {},
});
const ways = (over: Partial<StudentWays> = {}): StudentWays => ({
  understand: rank(null), solve: rank(null), teacher: null, evidence: [], ...over,
});
const teacher = { way: 'words' as const, reason: 'Talks it through at the board', at: '2026-12-31', agrees: null };

describe('buildWaysBlock', () => {
  it('says nothing without a guess about how they understand', () => {
    expect(buildWaysBlock(ways())).toBe('');
    expect(buildWaysBlock(ways({ solve: rank('graph') }))).toBe('');
  });

  it('describes the form, starts with the main one and offers the second', () => {
    const block = buildWaysBlock(ways({ understand: rank('graph', 'life') }));
    expect(block.indexOf('graph')).toBeGreaterThan(0);
    expect(block.indexOf('real thing')).toBeGreaterThan(block.indexOf('graph'));
  });

  it('puts the choice of the teacher first, without passing on what they wrote', () => {
    const block = buildWaysBlock(ways({ understand: rank('graph', 'life'), teacher }));
    expect(block.indexOf('plain words')).toBeLessThan(block.indexOf('graph'));
    expect(block).not.toContain('board');
    expect(block).not.toMatch(/teacher/i);
  });

  it('never names a type, so the chat cannot repeat it, and stays short', () => {
    for (const main of WAYS)
      for (const second of [null, ...WAYS]) {
        const block = buildWaysBlock(ways({ understand: rank(main, second) }));
        for (const way of WAYS) {
          expect(block).not.toMatch(new RegExp(`\\b${WAY_NAMES[way].en}\\b`, 'i'));
          expect(block).not.toContain(WAY_NAMES[way].he);
        }
        expect(block.length).toBeLessThan(800);
      }
  });

  it('is a part of its own, dropped after the student block and before the profile', () => {
    const block = buildWaysBlock(ways({ understand: rank('drawing') }));
    const { packs } = partitionInjectedContext(`core\n\n## This student\n- x\n\n${block}`);
    expect(packs.map((p) => p.id)).toEqual(['student', 'waysToExplain']);
    expect(CHAT_SECTION_PRIORITY.waysToExplain).toBeLessThan(CHAT_SECTION_PRIORITY.student);
    expect(CHAT_SECTION_PRIORITY.waysToExplain).toBeGreaterThan(CHAT_SECTION_PRIORITY.profile);
  });
});
