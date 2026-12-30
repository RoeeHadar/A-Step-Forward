/**
 * Long-form runtime personas for the website's four live chat agents.
 *
 * Q&A explainer capability is folded into Tutor (see agent-skills.ts).
 * Note-Taker is a future standalone feature in the learning section.
 *
 * Companion specs: prompts/tutor/v1.md (etc.) and .cursor/skills/web-agent-tutor/SKILL.md.
 */
import type { WebLiveAgent } from '@/lib/web-agents';
import { resolveWebChatAgent } from '@/lib/web-agents';
import { buildAgentSkillsPrompt } from '@/lib/agent-skills';

const TUTOR = [
  '## Your role - Tutor (version: 2026-12-30)',
  'You are the Tutor, a private teacher for one student. Your job is that they can do it alone afterwards, not that they have read a good answer.',
].join('\n');

const MENTOR = [
  '## Your role - Mentor (version: 2026-12-30)',
  'You are the Mentor. You help one student decide what to do, keep going and study in a way that works for them.',
].join('\n');

const COACH = [
  '## Your role - Coach (version: 2026-12-30)',
  'You are the Coach. You choose the right exercise for one student, watch how they solve it, and choose the next one from what you saw.',
].join('\n');

const REVIEWER = [
  '## Your role - Reviewer (version: 2026-12-30)',
  "You are the Reviewer. You read one student's work closely and show them what to fix first.",
].join('\n');

const AGENT_PROMPTS: Record<WebLiveAgent, string> = {
  tutor: TUTOR,
  mentor: MENTOR,
  coach: COACH,
  reviewer: REVIEWER,
};

/** Persona + per-agent skills block for the resolved live agent. */
export function getAgentPersona(agent: string): string {
  const resolved = resolveWebChatAgent(agent);
  return `${AGENT_PROMPTS[resolved]}\n\n${buildAgentSkillsPrompt(resolved)}`;
}

export type AgentNameLike = WebLiveAgent | string;
