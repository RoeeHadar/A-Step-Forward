import { describe, expect, it } from 'vitest';
import { dedupeAgentNotes, normalizeNoteText } from '@/lib/note-dedupe';

describe('AS-217 dedupeAgentNotes', () => {
  it('drops a case/whitespace-normalized exact duplicate, keeping higher importance', () => {
    const kept = dedupeAgentNotes([
      { id: 'a', content: 'Prefers a short worked numeric example before the general rule.', importance: 3, created_at: '2026-11-03T00:00:00Z' },
      { id: 'b', content: 'prefers a short worked numeric example before the general rule.', importance: 4, created_at: '2026-11-04T00:00:00Z' },
    ]);
    expect(kept.map((n) => n.id)).toEqual(['b']);
  });

  it('drops a shorter substring copy (>=24 normalized chars) and keeps the longer note', () => {
    const kept = dedupeAgentNotes([
      { id: 'n1', content: 'The learner often drops the cross term and writes (a+b)^2 = a^2 + b^2. A numeric check usually helps them see it.', importance: 5, created_at: '2026-11-01T00:00:00Z' },
      { id: 'n2', content: 'The learner often drops the cross term and writes (a+b)^2 = a^2 + b^2.', importance: 4, created_at: '2026-11-02T00:00:00Z' },
    ]);
    expect(kept.map((n) => n.id)).toEqual(['n1']);
  });

  it('keeps distinct unique notes including EVALTAG-style content', () => {
    const kept = dedupeAgentNotes([
      { id: 't', content: 'EVALTAG:sign_move the learner flips a sign when moving terms', importance: 5 },
      { id: 'u', content: 'Prefers numeric examples first', importance: 3 },
    ]);
    expect(kept.map((n) => n.id)).toEqual(['t', 'u']);
  });

  it('normalizeNoteText is stable for punctuation/case', () => {
    expect(normalizeNoteText('Hello, World!')).toBe(normalizeNoteText('hello world'));
  });
});
