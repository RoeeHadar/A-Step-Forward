export type DedupeNote = {
  id?: string;
  content: string;
  importance?: number | null;
  created_at?: string | null;
};

export function normalizeNoteText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function better(a: DedupeNote, b: DedupeNote): boolean {
  const ia = a.importance ?? 0;
  const ib = b.importance ?? 0;
  if (ia !== ib) return ia > ib;
  const ta = a.created_at ?? '';
  const tb = b.created_at ?? '';
  if (ta !== tb) return ta > tb;
  return false;
}

export function dedupeAgentNotes<T extends DedupeNote>(notes: T[]): T[] {
  const byNorm = new Map<string, T>();
  const order: string[] = [];
  for (const n of notes) {
    const key = normalizeNoteText(n.content);
    if (!key) continue;
    const prev = byNorm.get(key);
    if (!prev) {
      byNorm.set(key, n);
      order.push(key);
    } else if (better(n, prev)) {
      byNorm.set(key, n);
    }
  }
  const unique = order.map((k) => byNorm.get(k)!);
  const kept: T[] = [];
  for (const n of unique) {
    const norm = normalizeNoteText(n.content);
    const covered = kept.some((k) => {
      const kn = normalizeNoteText(k.content);
      return kn !== norm && kn.includes(norm) && norm.length >= 24;
    });
    if (covered) continue;
    const shorterIdx = kept.findIndex((k) => {
      const kn = normalizeNoteText(k.content);
      return kn !== norm && norm.includes(kn) && kn.length >= 24;
    });
    if (shorterIdx >= 0) {
      kept[shorterIdx] = n;
      continue;
    }
    kept.push(n);
  }
  return kept;
}
