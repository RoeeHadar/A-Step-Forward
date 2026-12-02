import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../../../');
const SRC = join(REPO, 'apps/web/src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
const countMain = (src: string) => (src.match(/<main[\s>]/g) ?? []).length;

const PAGES = [
  'app/learn/page.tsx',
  'app/learn/[subject]/page.tsx',
  'app/learn/[subject]/bagrut/page.tsx',
  'app/learn/[subject]/concept/[conceptId]/page.tsx',
  'app/learn/[subject]/[chunkIndex]/page.tsx',
] as const;

describe('AS-245 learn routes have exactly one <main>', () => {
  it('learn/layout.tsx uses OptionalAppShell, which has exactly one <main>, and no page adds another', () => {
    const layout = read('app/learn/layout.tsx');
    expect(layout).toContain('OptionalAppShell');
    expect(countMain(layout), 'learn/layout.tsx must not also wrap in <main>').toBe(0);

    const shell = read('components/optional-app-shell.tsx');
    expect(countMain(shell), 'OptionalAppShell must provide exactly one <main>').toBe(1);
    expect(shell).toMatch(
      /<main[\s\S]*?className=\{cn\(\s*'relative isolate min-w-0 flex-1 overflow-x-hidden'/,
    );

    const root = read('app/layout.tsx');
    expect(countMain(root), 'app/layout.tsx must not add a second <main>').toBe(0);

    const counts: Record<string, number> = {};
    for (const page of PAGES) {
      const pageMains = countMain(read(page));
      const composed = countMain(shell) + countMain(layout) + pageMains + countMain(root);
      counts[page] = composed;
      expect(pageMains, `${page} must not add its own <main> (would nest)`).toBe(0);
      expect(composed, `${page} composed <main> count`).toBe(1);
    }
    expect(Object.keys(counts)).toHaveLength(5);
    expect(Object.values(counts).every((n) => n === 1)).toBe(true);
  });
});
