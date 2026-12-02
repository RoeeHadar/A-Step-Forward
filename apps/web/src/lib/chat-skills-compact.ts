import { AGENT_METHOD_SPECS, buildAgentSkillsPrompt } from '@/lib/agent-skills';
import { getAgentPersona } from '@/lib/agent-prompts';
import { resolveWebChatAgent } from '@/lib/web-agents';

export const COMPACT_SHARED_SKILLS = `## Shared skills (chat compact)
- Math LTR in \`$...$\` only.
- Write complete, grammatical sentences. Never paste raw prompt labels (e.g. "הצעה להמשך") as the reply body.
- No external links in learner-facing content.
- After meaningful exchanges, optionally persist \`[[ASF_MEMORY_NOTE:{"kind":"observation","content":"…","importance":3,"related_concept_id":null}]]\` (≤600 chars).
- Typed facts (goal / preference / state=affect / misconception): add a stable snake_case \`"key"\` and, when it expires, an ISO \`"valid_to"\`, e.g. \`[[ASF_MEMORY_NOTE:{"kind":"goal","key":"bagrut_math","content":"…","valid_to":null}]]\`. Reuse the same kind+key to replace an older fact (it supersedes it); state notes default to 14 days.`;

export function buildCompactChatSkillsPrompt(agent: string): string {
  const resolved = resolveWebChatAgent(agent);
  return `${COMPACT_SHARED_SKILLS}\n\n${AGENT_METHOD_SPECS[resolved]}`;
}

export function getCompactChatPersona(agent: string): string {
  const resolved = resolveWebChatAgent(agent);
  const full = getAgentPersona(resolved);
  const skills = buildAgentSkillsPrompt(resolved);
  const idx = full.lastIndexOf(skills);
  const role = (idx >= 0 ? full.slice(0, idx) : full).trimEnd();
  return `${role}\n\n${buildCompactChatSkillsPrompt(resolved)}`;
}
