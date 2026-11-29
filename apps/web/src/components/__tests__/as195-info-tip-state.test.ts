/**
 * AS-195: the XP InfoTip has ONE state that drives both aria-expanded and visibility. A second tap closes and hides it,
 * Escape closes it (focus stays on the trigger), Tab away / an outside tap close it, and tap, keyboard focus and Enter
 * still open it. The tooltip box has no CSS hover/focus-within rules that could show it while aria-expanded is false.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import * as tip from '@/components/info-tip';

type Ev = 'press' | 'keyboard-focus' | 'blur' | 'mouse-enter' | 'mouse-leave' | 'escape' | 'outside';
const reducer = (tip as Record<string, unknown>).infoTipReducer as ((s: unknown, e: Ev) => unknown) | undefined;
const run = (events: Ev[]) => {
  const states: boolean[] = [];
  let s: unknown = false;
  for (const e of events) {
    s = reducer?.(s, e);
    states.push(s !== false && s !== undefined);
  }
  return states;
};

describe('AS-195 InfoTip state', () => {
  it('exports a single reducer for the open state', () => {
    expect(typeof reducer).toBe('function');
  });

  it('touch: tap opens, tap again closes, tap reopens, Escape closes, outside tap closes', () => {
    expect(run(['press', 'press', 'press', 'escape', 'press', 'outside'])).toEqual([true, false, true, false, true, false]);
  });

  it('keyboard: focus opens, Tab away (blur) closes, Escape closes, Enter toggles', () => {
    expect(run(['keyboard-focus', 'blur', 'keyboard-focus', 'escape', 'press', 'press'])).toEqual([true, false, true, false, true, false]);
  });

  it('keyboard: Enter on a focus-opened tip closes it (the key always changes aria-expanded), Enter again reopens', () => {
    expect(run(['keyboard-focus', 'press', 'press'])).toEqual([true, false, true]);
  });

  it('mouse: hover shows, leaving hides; a click pins it past mouse-leave and a second click closes', () => {
    expect(run(['mouse-enter', 'mouse-leave', 'mouse-enter', 'press', 'mouse-leave', 'press'])).toEqual([true, false, true, true, true, false]);
  });

  it('visibility comes only from the state: the closed box has no hover/focus-within rule', () => {
    const closed = tip.infoTipClass(false).split(/\s+/);
    const open = tip.infoTipClass(true).split(/\s+/);
    expect(closed).toContain('hidden');
    expect(closed.some((c) => c.startsWith('group-'))).toBe(false);
    expect(open).toContain('block');
    expect(open).not.toContain('hidden');
  });

  it('server render: aria-expanded false and the box hidden together; no group wrapper', () => {
    const html = renderToStaticMarkup(createElement(tip.InfoTip, { title: 'What is XP?', body: 'XP grows' }));
    expect(html).toContain('aria-expanded="false"');
    const cls = /role="tooltip" id="[^"]+" class="([^"]*)"/.exec(html)?.[1]?.split(/\s+/) ?? [];
    expect(cls).toContain('hidden');
    expect(cls.some((c) => c.startsWith('group-'))).toBe(false);
    expect(html).not.toMatch(/class="group[ "]/);
  });

  it('aria-expanded and the box class are derived from the same `open` value', () => {
    const src = readFileSync(join(__dirname, '..', 'info-tip.tsx'), 'utf8');
    expect(src).toContain('aria-expanded={open}');
    expect(src).toContain('className={infoTipClass(open)}');
    expect(src).toMatch(/const open = state !== false;/);
    expect(src).not.toMatch(/dismissed/);
  });
});
