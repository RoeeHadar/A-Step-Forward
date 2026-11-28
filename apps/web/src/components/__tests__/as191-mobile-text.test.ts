/**
 * AS-191: at 375px, text must not be cut off. Two contracts:
 *  - MarkdownMath code blocks (e.g. the ASCII limit flowchart) scroll horizontally on mobile instead of being clipped by an
 *    overflow-hidden lesson card;
 *  - single-line labels that used `truncate` wrap on mobile (max-sm:break-words) and keep the ellipsis from `sm` up, so desktop
 *    is unchanged.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Marquee } from '@/components/marquee';
import { MarkdownMath } from '@/components/markdown-math';

const SRC = join(__dirname, '..');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');
const MOBILE_WRAP = 'max-sm:break-words sm:truncate';

describe('AS-191 mobile text is not cut off', () => {
  it('MarkdownMath lets code blocks scroll on mobile', () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownMath, null, '```\nGiven: lim_{x→a} f(x)/g(x)\n         |\n         v\n```'),
    );
    expect(html).toContain('<pre>');
    expect(html).toContain('max-sm:[&amp;_pre]:overflow-x-auto');
  });

  it.each([
    ['lesson-reader.tsx', '{tocTitle}'],
    ['dashboard-content.tsx', '{conceptDisplayName(concept, locale)}'],
    ['week-training-card.tsx', '{reason}'],
    ['learner-streak-card.tsx', "{sub ? `${sub} · ` : ''}{detail}"],
    ['quiz-page-client.tsx', '{display}'],
    // r2: the chat-history preview (120-char server snippet) wraps in full on mobile
    ['chat-history-panel.tsx', "{s.preview?.trim() || (locale === 'he' ? 'שיחה' : 'Chat')}"],
  ])('%s wraps the label on mobile and truncates only from sm up', (file, content) => {
    const src = read(file);
    const at = src.indexOf(content);
    expect(at).toBeGreaterThan(-1);
    // the element that renders this text: the nearest className before it
    const before = src.slice(0, at);
    const cls = /className="([^"]*)"[^<]*$/.exec(before.slice(before.lastIndexOf('<')))?.[1] ?? '';
    expect(cls).toContain(MOBILE_WRAP);
    expect(cls.split(/\s+/)).not.toContain('truncate');
  });

  // r2: the home subject ticker must not cut chips off at 375px
  it('Marquee is a static wrapping list below sm (no transform, no clipped duplicate, no edge fades)', () => {
    const html = renderToStaticMarkup(
      createElement(Marquee, { pauseLabel: 'Pause', playLabel: 'Play' } as never, createElement('span', null, 'Bagrut Math — 4 Units'), createElement('span', null, 'Physics 2 — E&M')),
    );
    const divs = [...html.matchAll(/<div class="([^"]*)"([^>]*)>/g)].map((m) => ({ cls: (m[1] ?? '').split(/\s+/), attrs: m[2] ?? '' }));
    const track = divs.find((d) => d.cls.includes('whitespace-nowrap'));
    expect(track?.cls).toEqual(expect.arrayContaining(['max-sm:transform-none!', 'max-sm:whitespace-normal']));
    const groups = divs.filter((d) => d.cls.includes('gap-4') && !d.cls.includes('whitespace-nowrap'));
    expect(groups).toHaveLength(2);
    expect(groups[0]?.cls).toEqual(expect.arrayContaining(['max-sm:flex-wrap', 'max-sm:shrink', 'max-sm:w-full']));
    expect(groups[1]?.attrs).toContain('aria-hidden');
    expect(groups[1]?.cls).toContain('max-sm:hidden');
    const fades = divs.filter((d) => d.cls.includes('pointer-events-none'));
    expect(fades).toHaveLength(2);
    for (const f of fades) expect(f.cls).toContain('max-sm:hidden');
  });
});
