import { describe, expect, it } from 'vitest';
import { CHAT_CONTEXT, fitSystemSections } from './chat-context-policy';
import {
  assembleChatSystemPrompt,
  buildHowToTeachBlock,
  filterNotesByRelevance,
  partitionInjectedContext,
} from './chat-context-builder';

describe('chat-context-builder (ADR-0015)', () => {
  it('partitionInjectedContext keeps baseline in core and packs optional headers', () => {
    const full = [
      '## A Step Forward — compact baseline',
      'core rules here',
      '## Response language',
      '- Hebrew',
      '## Learner profile (internal facts — paraphrase; never dump field-by-field)',
      '- Goal: bagrut',
      '## Mastery so far',
      '- Weak areas: integrals',
      '## Active week',
      '- Week 2',
    ].join('\n');
    const { core, packs } = partitionInjectedContext(full);
    expect(core).toContain('compact baseline');
    expect(core).toContain('Response language');
    expect(packs.map((p) => p.id)).toEqual(
      expect.arrayContaining(['profile', 'mastery', 'activeWeek']),
    );
  });

  it('assembleChatSystemPrompt drops low-priority packs before core', () => {
    const core = 'CORE_IDENTITY';
    const packs = [
      { id: 'xp' as const, content: '## XP\n' + 'x'.repeat(10_000) },
      { id: 'mastery' as const, content: '## Mastery so far\n' + 'm'.repeat(10_000) },
      { id: 'profile' as const, content: '## Learner profile\nkeep-me-profile' },
    ];
    const { system, dropped } = assembleChatSystemPrompt(core, packs, '\n\nTAIL');
    expect(system).toContain('CORE_IDENTITY');
    expect(system).toContain('TAIL');
    expect(system.length).toBeLessThanOrEqual(CHAT_CONTEXT.maxSystemChars);
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped).toContain('xp');
  });

  it('fitSystemSections never drops priority >= 90', () => {
    const result = fitSystemSections(
      [
        { id: 'core', content: 'c'.repeat(12_000), priority: 100 },
        { id: 'notes', content: 'n'.repeat(12_000), priority: 40 },
      ],
      '\n\nTAIL',
    );
    expect(result.system).toContain('c'.repeat(100));
    expect(result.dropped).toContain('notes');
    expect(result.dropped).not.toContain('core');
  });

  it('a note on the topic of the question comes before more important ones', () => {
    const general = Array.from({ length: 8 }, (_, i) => ({
      content: `general ${i}`, kind: 'preference', importance: 5, related_concept_id: null,
    }));
    const onTopic = { content: 'mixes up the inner function', kind: 'observation', importance: 1, related_concept_id: 'chain_rule' };
    const notes = [...general, onTopic];
    expect(filterNotesByRelevance(notes, 'made-up', { topics: ['chain_rule'] })[0]).toBe(onTopic);
    expect(filterNotesByRelevance(notes, 'made-up', { topics: ['limits'] })).not.toContain(onTopic);
  });

  it('earlier chats are an optional section, not part of the core', () => {
    const { core, packs } = partitionInjectedContext('core\n## From earlier chats (counted)\n- made-up');
    expect(core).not.toContain('made-up');
    expect(packs.map((p) => p.id)).toEqual(['earlierChats']);
  });

  it('filterNotesByRelevance keeps overlapping or high-importance notes', () => {
    const notes = [
      { content: 'struggles with integrals', importance: 2 },
      { content: 'likes morning study', importance: 5 },
      { content: 'unrelated hobby pottery', importance: 2 },
    ];
    const kept = filterNotesByRelevance(notes, 'help me with integrals please');
    expect(kept.map((n) => n.content)).toContain('struggles with integrals');
    expect(kept.map((n) => n.content)).not.toContain('unrelated hobby pottery');
  });

  it('filterNotesByRelevance keeps misconception notes without token overlap', () => {
    const notes = [
      { content: 'confuses chain rule with product rule', kind: 'misconception', importance: 3 },
      { content: 'unrelated hobby pottery', kind: 'observation', importance: 2 },
    ];
    const kept = filterNotesByRelevance(notes, 'what is a derivative?');
    expect(kept.map((n) => n.content)).toContain('confuses chain rule with product rule');
    expect(kept.map((n) => n.content)).not.toContain('unrelated hobby pottery');
  });

  it('buildHowToTeachBlock encodes dialogue mode and explanation style', () => {
    const block = buildHowToTeachBlock({
      tutorMode: 'direct',
      preferredStyle: 'practice_first',
      attentionSpanMin: 20,
    });
    expect(block).toContain('direct');
    expect(block).toContain('practice_first');
    expect(block).toContain('20');
  });
});
