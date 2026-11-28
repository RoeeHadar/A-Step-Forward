/**
 * AS-197 (WCAG 1.4.13 content on hover or focus): a hover-opened InfoTip closes with Escape even when its button does not
 * have focus (dismissible), and the pointer can move from the trigger onto the box without it closing (hoverable): the open
 * box takes the pointer, a `before:` strip covers the gap, and hover is tracked on the wrapper around trigger + box.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import * as tip from '@/components/info-tip';

type Ev = 'press' | 'keyboard-focus' | 'blur' | 'mouse-enter' | 'mouse-leave' | 'escape' | 'outside';
const docKey = (tip as Record<string, unknown>).infoTipDocumentKey as ((key: string, d: (e: Ev) => void) => void) | undefined;
const src = readFileSync(join(__dirname, '..', 'info-tip.tsx'), 'utf8');

describe('AS-197 InfoTip WCAG 1.4.13', () => {
  it('dismissible: a document-level Escape closes the tip (no focus on the trigger needed); other keys do nothing', () => {
    expect(typeof docKey).toBe('function');
    const seen: Ev[] = [];
    docKey?.('Escape', (e) => seen.push(e));
    docKey?.('Enter', (e) => seen.push(e));
    docKey?.('a', (e) => seen.push(e));
    expect(seen).toEqual(['escape']);
    // and the reducer closes a hover-opened tip on that event
    expect(tip.infoTipReducer('hover', 'escape')).toBe(false);
  });

  it('dismissible: the Escape listener is on document while the tip is open and removed on close', () => {
    expect(src).toMatch(/document\.addEventListener\('keydown', key\)/);
    expect(src).toMatch(/document\.removeEventListener\('keydown', key\)/);
  });

  it('hoverable: the open box takes the pointer and a before: strip bridges the gap to the trigger', () => {
    const open = tip.infoTipClass(true).split(/\s+/);
    expect(open).not.toContain('pointer-events-none');
    expect(open).toContain('mt-2');
    expect(open).toEqual(expect.arrayContaining(['before:absolute', 'before:inset-x-0', 'before:-top-2', 'before:h-2']));
    expect(tip.infoTipClass(false).split(/\s+/)).toContain('hidden');
  });

  it('hoverable: mouse enter/leave are tracked on the wrapper (trigger + box), not on the button alone', () => {
    const wrapper = /<span\s+ref=\{root\}[\s\S]*?>\s*<button/.exec(src)?.[0] ?? '';
    expect(wrapper).toContain("dispatch('mouse-enter')");
    expect(wrapper).toContain("dispatch('mouse-leave')");
    const button = /<button[\s\S]*?<\/button>/.exec(src)?.[0] ?? '';
    expect(button).not.toMatch(/onPointerEnter|onPointerLeave|onMouseEnter|onMouseLeave/);
  });

  it('persistent: a hover-opened tip only closes on leave, Escape, blur or outside (no timer)', () => {
    expect(tip.infoTipReducer('hover', 'mouse-enter')).toBe('hover');
    expect(tip.infoTipReducer('hover', 'keyboard-focus')).toBe('hover');
    expect(tip.infoTipReducer('hover', 'mouse-leave')).toBe(false);
    expect(src).not.toMatch(/setTimeout|setInterval/);
  });
});
