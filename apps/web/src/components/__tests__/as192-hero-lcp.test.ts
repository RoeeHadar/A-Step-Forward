/**
 * AS-192: the home hero (the throttled-mobile LCP element) must be painted from the server HTML. framer-motion writes each
 * element's `initial` style into the SSR markup, so an `initial: { opacity: 0 }` hero stayed invisible until hydration plus
 * the fade (LCP 4.7 s on Slow 4G / 4x CPU). The hero may still slide in, but nothing above the fold starts at opacity 0.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { getMessages } from '@/i18n/messages';

const st = vi.hoisted(() => ({ locale: 'en' as 'en' | 'he' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown; [k: string]: unknown }) =>
    createElement('a', { href, className: rest.className as string }, children as never),
}));
vi.mock('@/providers/i18n-provider', () => ({
  useI18n: () => ({ locale: st.locale, messages: getMessages(st.locale), setLocale: () => undefined }),
}));

import { LandingHero } from '@/components/landing-hero';

const opening = (html: string, marker: string) => {
  const at = html.indexOf(marker);
  expect(at).toBeGreaterThan(-1);
  const start = html.lastIndexOf('<', at);
  return html.slice(start, html.indexOf('>', at) + 1);
};

describe.each(['en', 'he'] as const)('AS-192 hero is visible in the server HTML (%s)', (locale) => {
  it('h1, subtitle, CTAs and the tutor preview card do not start at opacity 0', () => {
    st.locale = locale;
    const t = getMessages(locale).landing;
    const html = renderToStaticMarkup(createElement(LandingHero));
    const hero = html.slice(0, html.indexOf('iridescent-border') + 200);
    expect(hero).toContain(t.subtitle);
    for (const tag of [opening(html, 'font-display text-[2.75rem]'), opening(html, 'mt-7 max-w-lg'), opening(html, 'mt-9 flex flex-wrap items-center gap-3'), opening(html, 'iridescent-border relative')]) {
      expect(tag).not.toMatch(/opacity:\s*0(?![.\d])/);
    }
  });
});
