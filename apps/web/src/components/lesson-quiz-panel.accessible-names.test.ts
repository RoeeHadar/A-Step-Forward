/**
 * AS-241: the four lesson-quiz answer widgets (numeric/fill input, short_answer
 * input, match select, open/derivation textarea) must each have an accessible
 * name via aria-label or aria-labelledby. Static source scan; no jsdom.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(join(__dirname, 'lesson-quiz-panel.tsx'), 'utf8');

const TARGETS: { section: string; tag: string }[] = [
  { section: 'numeric / fill_blank', tag: 'input' },
  { section: 'short_answer', tag: 'input' },
  { section: 'match', tag: 'select' },
  { section: 'open / derivation', tag: 'textarea' },
];

function firstTagInSection(section: string, tag: string): { line: number; chunk: string } | null {
  const lines = SRC.split('\n');
  const needle = `{/* ${section}`;
  const start = lines.findIndex((l) => l.includes(needle));
  if (start < 0) return null;
  const open = `<${tag}`;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const idx = line.indexOf(open);
    if (idx < 0) continue;
    let block = line.slice(idx);
    if (!block.includes('>')) {
      for (let j = i + 1; j < Math.min(lines.length, i + 25); j++) {
        const extra = lines[j] ?? '';
        block += '\n' + extra;
        if (extra.includes('>')) break;
      }
    }
    const m = block.match(new RegExp(`<${tag}\\b[\\s\\S]*?>`));
    return { line: i + 1, chunk: m ? m[0] : block };
  }
  return null;
}

function hasAccessibleName(chunk: string): boolean {
  return /\baria-label\b|\baria-labelledby\b/.test(chunk);
}

describe('AS-241 lesson-quiz-panel accessible names', () => {
  it('gives aria-label or aria-labelledby to the four answer widgets', () => {
    const unnamed: string[] = [];
    for (const t of TARGETS) {
      const found = firstTagInSection(t.section, t.tag);
      expect(found, `missing <${t.tag}> in section ${t.section}`).not.toBeNull();
      if (!found) continue;
      if (!hasAccessibleName(found.chunk)) {
        unnamed.push(`${t.section} <${t.tag}> at :${found.line}`);
      }
    }
    expect(unnamed, `unnamed widgets: ${unnamed.join('; ')}`).toEqual([]);
  });
});
