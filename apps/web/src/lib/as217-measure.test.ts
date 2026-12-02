import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { assembleBudgetComponents, type BudgetNote } from '@/lib/as217-prompt-budget';
import type { DigestNote } from '@/lib/agent-handoff-digest';
import { dedupeAgentNotes } from '@/lib/note-dedupe';

const ITEM = process.env.AS217_ITEM || '/workspace/ai-env/items/AS-224';

type Transcript = {
  id: string;
  lang: 'he' | 'en';
  turns: Array<{ role: string; text: string; turn?: number | string; kind?: string }>;
};

function loadJson<T>(p: string): T {
  return JSON.parse(fs.readFileSync(p, 'utf8')) as T;
}

function maybeDedupe(): ((notes: BudgetNote[]) => BudgetNote[]) | undefined {
  return process.env.AS217_DEDUPE === '1' ? dedupeAgentNotes : undefined;
}

function tutorTurns(t: Transcript, fixture: {
  notes: BudgetNote[];
  peer_notes: DigestNote[];
  rag_passages: Array<{ id: string; text: string }>;
  profile_block: string;
}, applyDedupe?: (notes: BudgetNote[]) => BudgetNote[]) {
  const rows = [];
  const hist: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const turn of t.turns) {
    const role = turn.role === 'tutor' || turn.role === 'assistant' ? 'assistant' : 'user';
    if (role === 'assistant') {
      const lastUser = [...hist].reverse().find((h) => h.role === 'user');
      const message = lastUser?.content ?? '';
      const comps = assembleBudgetComponents({
        message,
        lang: t.lang,
        history: hist.slice(),
        notes: fixture.notes,
        peerNotes: fixture.peer_notes,
        ragPassages: fixture.rag_passages,
        profileBlock: fixture.profile_block,
        applyDedupe,
      });
      rows.push({
        dialogue_id: t.id,
        lang: t.lang,
        turn: turn.turn,
        message,
        ...comps,
      });
    }
    hist.push({ role, content: turn.text });
  }
  return rows;
}

describe('AS-217 prompt budget measurement helper', () => {
  it('assembles five named components for a smoke turn', () => {
    const fixture = loadJson<{
      notes: BudgetNote[];
      peer_notes: DigestNote[];
      rag_passages: Array<{ id: string; text: string }>;
      profile_block: string;
    }>(path.join(ITEM, 'data/context-fixture.json'));
    const comps = assembleBudgetComponents({
      message: 'True or False: (a+b)^2 = a^2 + b^2',
      lang: 'en',
      history: [{ role: 'user', content: 'True' }],
      notes: fixture.notes,
      peerNotes: fixture.peer_notes,
      ragPassages: fixture.rag_passages,
      profileBlock: fixture.profile_block,
    });
    expect(comps.system.length).toBeGreaterThan(100);
    expect(comps.memory_notes).toContain('## My private notes');
    expect(comps.handoff_digest).toContain('## Cross-agent handoff digest');
    expect(comps.rag_context).toContain('## Source passages');
    expect(comps.history).toContain('user: True');
  });

  it('dumps all 20 AS-212 dialogues when AS217_OUT is set', () => {
    const out = process.env.AS217_OUT;
    if (!out) {
      expect(true).toBe(true);
      return;
    }
    const fixture = loadJson<{
      notes: BudgetNote[];
      peer_notes: DigestNote[];
      rag_passages: Array<{ id: string; text: string }>;
      profile_block: string;
    }>(path.join(ITEM, 'data/context-fixture.json'));
    const dir = path.join(ITEM, 'input/transcripts');
    const ids = [
      ...Array.from({ length: 10 }, (_, i) => `E${i + 1}`),
      ...Array.from({ length: 10 }, (_, i) => `H${i + 1}`),
    ];
    const applyDedupe = maybeDedupe();
    const rows = [];
    for (const id of ids) {
      const t = loadJson<Transcript>(path.join(dir, `${id}.json`));
      rows.push(...tutorTurns(t, fixture, applyDedupe));
    }
    expect(ids).toHaveLength(20);
    expect(rows.length).toBeGreaterThan(20);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ n_dialogues: 20, n_turns: rows.length, dedupe: Boolean(applyDedupe), rows }, null, 2));
  });
});
