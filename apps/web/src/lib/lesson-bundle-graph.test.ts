import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('pages and routes do not load the lesson bundle on server start', () => {
  const SRC = path.resolve(__dirname, '..');
  const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?from\s*)?['"]([^'"]+)['"]/gm;

  function resolve(from: string, spec: string): string | null {
    const base = spec.startsWith('@/')
      ? path.join(SRC, spec.slice(2))
      : spec.startsWith('.')
        ? path.resolve(path.dirname(from), spec)
        : null;
    if (!base) return null;
    return (
      ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
        .map((ext) => base + ext)
        .find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) ?? null
    );
  }

  it('no page, layout or route reaches it through static imports', () => {
    const roots = fs
      .readdirSync(path.join(SRC, 'app'), { recursive: true, encoding: 'utf8' })
      .filter((f) => /(?:^|[\\/])(?:page|layout|route)\.tsx?$/.test(f))
      .map((f) => path.join(SRC, 'app', f));
    expect(roots.length).toBeGreaterThan(50);

    const seen = new Map<string, string | null>(roots.map((r) => [r, null]));
    const queue = [...roots];
    const offenders: string[] = [];
    for (let file = queue.shift(); file; file = queue.shift()) {
      if (file.endsWith('lessons-bundle.generated.json')) {
        const chain: string[] = [];
        for (let f: string | null | undefined = file; f; f = seen.get(f)) {
          chain.unshift(path.relative(SRC, f));
        }
        offenders.push(chain.join(' -> '));
      }
      if (file.endsWith('.json')) continue;
      for (const m of fs.readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
        const target = m[1] ? resolve(file, m[1]) : null;
        if (!target || seen.has(target)) continue;
        seen.set(target, file);
        queue.push(target);
      }
    }
    expect(offenders).toEqual([]);
  });
});
