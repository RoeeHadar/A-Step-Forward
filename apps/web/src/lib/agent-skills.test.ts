/** What must stay in every chat's always-on text, however it is worded (no live model). */
import { describe, expect, it } from 'vitest';
import { getAgentPersona } from './agent-prompts';

const AGENTS = ['tutor', 'mentor', 'coach', 'reviewer'] as const;
/** Site rules every chat needs, each with the words that carry it. */
const RULES: Array<[string, RegExp]> = [
  ['the message wins over stored facts', /current message wins/],
  ['no invented plan, scores or lessons', /Never invent them/],
  ['no made-up citations', /only for material shown below/],
  ['mean of n values', /target_mean \* n/],
  ['open practice exercise stays closed', /PRACTICE ARENA context[^\n]*hints only/],
  ['no promise of exam success', /Never promise success/],
  ['plan changes only after a yes', /only after they confirm/],
  ['known facts are not asked again', /hours or pace, never ask/],
  ['real pages only', /\/app\/practice/],
  ['math and physics only', /math and physics only/],
  ['no external links', /no external links/],
  ['natural Hebrew', /natural Israeli classroom Hebrew/],
  ['notes and citations have their tags', /ASF_MEMORY_NOTE[\s\S]*ASF_CITE/],
  ['distress', /adult they trust/],
];

describe('always-on text of the chats', () => {
  it.each(AGENTS)('%s keeps every site rule', (agent) => {
    const text = getAgentPersona(agent);
    expect(RULES.filter(([, rule]) => !rule.test(text)).map(([name]) => name)).toEqual([]);
  });

  it.each(AGENTS)('%s has its own job and no internal terms', (agent) => {
    const text = getAgentPersona(agent);
    expect(text).toMatch(new RegExp(`^## Your role - ${agent}`, 'i'));
    expect(text).toMatch(new RegExp(`## ${agent} skills`, 'i'));
    expect(text).not.toMatch(/ADR-|FSRS|hybrid|corpus|authoriz|atoms?\b/i);
  });

  it('teaching order is not in the roles: it lives in teaching-moves.ts', () => {
    for (const agent of AGENTS) {
      expect(getAgentPersona(agent)).not.toMatch(/socratic|theory_first|practice_first/i);
    }
  });
});
