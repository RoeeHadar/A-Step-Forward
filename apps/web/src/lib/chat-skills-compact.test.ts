import { describe, expect, it } from 'vitest';
import { AGENT_METHOD_SPECS, buildAgentSkillsPrompt } from '@/lib/agent-skills';
import { getAgentPersona } from '@/lib/agent-prompts';
import {
  COMPACT_SHARED_SKILLS,
  buildCompactChatSkillsPrompt,
  getCompactChatPersona,
} from '@/lib/chat-skills-compact';

describe('AS-217 compact chat skills', () => {
  it('keeps unique memory-tag, typed-fact, LTR, no-links, and raw-label rules', () => {
    expect(COMPACT_SHARED_SKILLS).toContain('[[ASF_MEMORY_NOTE:');
    expect(COMPACT_SHARED_SKILLS).toContain('"key"');
    expect(COMPACT_SHARED_SKILLS).toContain('"valid_to"');
    expect(COMPACT_SHARED_SKILLS).toContain('$...$');
    expect(COMPACT_SHARED_SKILLS).toContain('No external links');
    expect(COMPACT_SHARED_SKILLS).toContain('הצעה להמשך');
  });

  it('includes the agent method must/must-not lines (ROLE)', () => {
    const tutor = buildCompactChatSkillsPrompt('tutor');
    expect(tutor).toContain(AGENT_METHOD_SPECS.tutor);
    expect(tutor).toContain('Must:');
    expect(tutor).toContain('Must not:');
  });

  it('getCompactChatPersona keeps the role heading and is shorter than the full persona', () => {
    const compact = getCompactChatPersona('tutor');
    const full = getAgentPersona('tutor');
    expect(compact).toContain('## Your role - Tutor');
    expect(compact).toContain(AGENT_METHOD_SPECS.tutor);
    expect(compact).toContain('[[ASF_MEMORY_NOTE:');
    expect(compact.length).toBeLessThan(full.length);
    expect(compact).not.toContain('### Practice arena');
  });

  it('does not change buildAgentSkillsPrompt or getAgentPersona full strings', () => {
    const skills = buildAgentSkillsPrompt('tutor');
    expect(skills).toContain('## Shared skills');
    expect(skills).toContain('## Tutor skills');
    expect(skills).toContain('### Practice arena');
    expect(getAgentPersona('tutor')).toContain(skills);
  });
});
