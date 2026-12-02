import { buildCompactAgentBaseline } from '@/lib/agent-baseline';
import { getCompactChatPersona } from '@/lib/chat-skills-compact';
import { dedupeAgentNotes } from '@/lib/note-dedupe';
import { buildHandoffDigest, type DigestNote, type LiveAgentId } from '@/lib/agent-handoff-digest';
import {
  assembleChatSystemPrompt,
  buildHowToTeachBlock,
  filterNotesByRelevance,
  type ChatContextPack,
} from '@/lib/chat-context-builder';
import {
  CHAT_BREVITY_RULE_COMPACT,
  CHAT_CONTEXT,
  compactMemoryTurns,
  truncateChatText,
} from '@/lib/chat-context-policy';
import { languageInstructionBlock } from '@/lib/chat-response-language';
import { factDisplayText } from '@/lib/typed-facts';

export type BudgetNote = {
  id: string;
  agent: string;
  kind: string;
  content: string;
  importance?: number | null;
  related_concept_id?: string | null;
  created_at?: string | null;
};

export type BudgetComponents = {
  system: string;
  memory_notes: string;
  handoff_digest: string;
  rag_context: string;
  history: string;
};

export type MeasureInput = {
  message: string;
  lang: 'he' | 'en';
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  notes: BudgetNote[];
  peerNotes: DigestNote[];
  ragPassages: Array<{ id: string; text: string }>;
  profileBlock: string;
  applyDedupe?: (notes: BudgetNote[]) => BudgetNote[];
};

const RAG_CHUNK_CHARS = 520;

export function formatNotesBlock(agent: string, notes: BudgetNote[]): string {
  if (notes.length === 0) return '';
  const lines = [
    `## My private notes on this learner (agent: ${agent})`,
    '(These are hints — do not let them override the current question.)',
  ];
  for (const n of notes) {
    const tag = n.related_concept_id ? ` [${n.related_concept_id}]` : '';
    lines.push(
      `- [id:${n.id}] (${n.kind})${tag} ${truncateChatText(factDisplayText(n.content), CHAT_CONTEXT.maxAgentNoteChars)}`,
    );
  }
  return lines.join('\n');
}

export function formatRagBlock(passages: Array<{ id: string; text: string }>): string {
  if (passages.length === 0) return '';
  const body = passages
    .map((p) => `- [${p.id}] ${truncateChatText(p.text, RAG_CHUNK_CHARS)}`)
    .join('\n');
  return [
    '## Source passages (authored corpus — ground your answer in these when relevant)',
    'If you materially use one, soft-cite once at the very end. Never invent citations.',
    body,
  ].join('\n');
}

export function assembleBudgetComponents(input: MeasureInput): BudgetComponents {
  const locale = input.lang === 'en' ? 'en' : 'he';
  const agent: LiveAgentId = 'tutor';

  let notes = filterNotesByRelevance(input.notes, input.message);
  const dedupe = input.applyDedupe ?? dedupeAgentNotes;
  notes = dedupe(notes);

  const memory_notes = formatNotesBlock(agent, notes);
  const handoff_digest = buildHandoffDigest({
    readingAgent: agent,
    notes: input.peerNotes,
  });
  const rag_context = formatRagBlock(input.ragPassages);

  const historyTurns = compactMemoryTurns(input.history);
  const history = historyTurns.map((t) => `${t.role}: ${t.content}`).join('\n');

  const core = [
    buildCompactAgentBaseline(),
    getCompactChatPersona(agent),
    languageInstructionBlock(locale),
  ].join('\n\n');

  const packs: ChatContextPack[] = [
    { id: 'howToTeach', content: buildHowToTeachBlock({ tutorMode: 'socratic', preferredStyle: 'mixed', attentionSpanMin: 20 }) },
    { id: 'profile', content: input.profileBlock },
  ];
  const tail = `\n\n${CHAT_BREVITY_RULE_COMPACT}`;
  const fitted = assembleChatSystemPrompt(core, packs, tail);

  return {
    system: fitted.system,
    memory_notes,
    handoff_digest,
    rag_context,
    history,
  };
}

export function joinPrompt(c: BudgetComponents): string {
  return [c.system, c.memory_notes, c.handoff_digest, c.rag_context, c.history]
    .filter((s) => s && s.trim())
    .join('\n\n');
}
