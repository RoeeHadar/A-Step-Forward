export interface FactMeta {
  key: string;
  n: number;
  valid_to: string | null;
}

const ENVELOPE_RE = /\s*⟦fact (\{[^⟧]*\})⟧\s*$/;

export function normalizeFactKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const k = raw.trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
  return k || null;
}

export function normalizeValidTo(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function decodeFactContent(content: string): { text: string; meta: FactMeta | null } {
  const m = ENVELOPE_RE.exec(content ?? '');
  if (!m) return { text: content ?? '', meta: null };
  try {
    const j = JSON.parse(m[1]!) as Partial<FactMeta>;
    const key = normalizeFactKey(j.key);
    if (!key) return { text: content, meta: null };
    const n = typeof j.n === 'number' && Number.isFinite(j.n) && j.n >= 1 ? Math.floor(j.n) : 1;
    return { text: content.slice(0, m.index), meta: { key, n, valid_to: normalizeValidTo(j.valid_to) } };
  } catch {
    return { text: content, meta: null };
  }
}

export function factDisplayText(content: string): string {
  return decodeFactContent(content).text;
}
