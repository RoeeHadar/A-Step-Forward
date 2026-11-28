/**
 * AS-193 (WCAG 2.2.2, touch): the home subject ticker honours prefers-reduced-motion, does not animate below sm, and has a
 * keyboard-reachable pause/play toggle with a localised name; the XP info opens on tap (a real button toggles it) while
 * hover/focus keep working.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import * as marquee from '@/components/marquee';
import { getMessages } from '@/i18n/messages';

const SRC = join(__dirname, '..');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');
// loaded lazily so a missing module fails these cases instead of the whole file
const infoTip = async () => (await import('@/components/' + 'info-tip')) as typeof import('@/components/info-tip');

describe('AS-193 ticker motion', () => {
  const render = () =>
    renderToStaticMarkup(
      createElement(marquee.Marquee, { pauseLabel: 'Pause it', playLabel: 'Play it' } as never, createElement('span', null, 'Physics')),
    );

  it('only animates without reduced motion, from sm up, and while not paused', () => {
    const f = (marquee as Record<string, unknown>).marqueeShouldAnimate as
      | ((s: { reducedMotion: boolean | null; narrow: boolean; paused: boolean }) => boolean)
      | undefined;
    expect(typeof f).toBe('function');
    expect(f?.({ reducedMotion: null, narrow: false, paused: false })).toBe(true);
    expect(f?.({ reducedMotion: true, narrow: false, paused: false })).toBe(false);
    expect(f?.({ reducedMotion: false, narrow: true, paused: false })).toBe(false);
    expect(f?.({ reducedMotion: false, narrow: false, paused: true })).toBe(false);
    expect((marquee as Record<string, unknown>).MARQUEE_STATIC_QUERY).toBe('(max-width: 639.98px)');
  });

  it('track is pinned static under motion-reduce and below sm (CSS fallback before hydration)', () => {
    const track = /<div class="([^"]*whitespace-nowrap[^"]*)"/.exec(render())?.[1]?.split(/\s+/) ?? [];
    expect(track).toEqual(expect.arrayContaining(['max-sm:transform-none!', 'motion-reduce:transform-none!']));
  });

  it('renders a pause toggle button with the caller-provided name, hidden where nothing moves', () => {
    const btn = /<button([^>]*)>/.exec(render())?.[1] ?? '';
    expect(btn).toContain('type="button"');
    expect(btn).toContain('aria-label="Pause it"');
    expect(btn).toMatch(/class="[^"]*max-sm:hidden[^"]*motion-reduce:hidden/);
    expect(btn).toMatch(/focus-visible:ring-2/);
  });

  it('landing passes localised EN+HE names (Hebrew plural address)', () => {
    const en = getMessages('en').landing as Record<string, unknown>;
    const he = getMessages('he').landing as Record<string, unknown>;
    expect(en.tickerPause).toBe('Pause the subject ticker');
    expect(en.tickerPlay).toBe('Play the subject ticker');
    expect(he.tickerPause).toBe('עצרו את פס הנושאים');
    expect(he.tickerPlay).toBe('הפעילו את פס הנושאים');
    expect(read('landing-hero.tsx')).toContain('pauseLabel={t.tickerPause} playLabel={t.tickerPlay}');
  });
});

describe('AS-193 XP info opens on tap', () => {
  it('InfoTip renders a visible button that controls the tooltip', async () => {
    const { InfoTip } = await infoTip();
    const html = renderToStaticMarkup(createElement(InfoTip, { title: 'What is XP?', body: 'XP grows' }));
    const btn = /<button([^>]*)>/.exec(html)?.[1] ?? '';
    expect(btn).toContain('aria-label="What is XP?"');
    expect(btn).toContain('aria-expanded="false"');
    expect(btn).not.toMatch(/class="[^"]*sr-only/);
    const id = /aria-describedby="([^"]+)"/.exec(btn)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`role="tooltip" id="${id}"`);
  });

  // AS-195: hover/keyboard focus now open the same state that drives aria-expanded (see as195-info-tip-state.test.ts),
  // so the closed box is plainly hidden instead of being shown by group-hover/focus-within CSS.
  it('closed: hidden; open: always shown', async () => {
    const { infoTipClass } = await infoTip();
    expect(infoTipClass(false).split(/\s+/)).toContain('hidden');
    expect(infoTipClass(true).split(/\s+/)).toContain('block');
    expect(infoTipClass(true).split(/\s+/)).not.toContain('hidden');
  });

  it('progress dashboard uses InfoTip instead of the hover-only box + sr-only button', () => {
    const src = read('progress-dashboard.tsx');
    expect(src).toContain('<InfoTip title={t.xpHintTitle} body={t.xpHintBody} />');
    expect(src).not.toMatch(/className="sr-only"\s+aria-label=\{t\.xpHintTitle\}/);
  });
});
