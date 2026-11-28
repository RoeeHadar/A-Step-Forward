/**
 * AS-157: the persona editor renders only learner copy on save / rebuild / reset failures (the request
 * logic and its behaviour tests live in lib/persona-actions.ts + .test.ts). Loadable on base on purpose.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

describe('AS-157 persona editor wiring', () => {
  const s = src('components/persona-editor.tsx');
  it('never renders a raw body, err.message or the skip code', () => {
    expect(s).not.toMatch(/\.text\(\)/);
    expect(s).not.toMatch(/err(or)?\.message/);
    expect(s).not.toMatch(/rebuild_skipped\(status\.result\.reason/);
    expect(s).toContain('rebuildSkippedText(lang, status.result.reason, t.rebuild_skipped)');
  });
  it.each([
    ['savePersonaText(lang, text, t.save_error)'],
    ['rebuildPersona(lang, t.rebuild_error)'],
    ['requestReset(lang, t.reset_error)'],
  ])('uses %s and renders r.msg', (call) => {
    expect(s).toContain(call);
    expect(s).toContain("setStatus({ kind: 'error', msg: r.msg })");
  });
  it('try-again copy is plural (נסו), not singular', () => {
    expect(s).not.toMatch(/נסה\/י|נסה שוב/);
    expect(s).toContain("save_error: 'השמירה נכשלה. נסו שוב.'");
  });
});
