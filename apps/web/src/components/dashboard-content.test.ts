/** The real dashboard, rendered to HTML with a made-up plan. Only the link, language and page address are stand-ins. */
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { LearningPlan } from '@asf/schemas/learning_path';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('next/link', () => ({
  default: ({ href, className, children }: ComponentProps<'a'>) =>
    createElement('a', { href, className }, children),
}));
vi.mock('@/providers/i18n-provider', async () => {
  const { getMessages } = await import('@/i18n/messages');
  return { useI18n: () => ({ locale: 'en', messages: getMessages('en'), setLocale: () => {} }) };
});

import { DashboardContent } from './dashboard-content';

/** The block at the top of the page for a week with these mastery scores. */
function openingBlock(masteries: Array<number | null>): string {
  const plan = {
    id: 'p',
    status: 'active',
    weeks: [
      {
        week_number: 1,
        status: 'active',
        concepts: masteries.map((mastery, i) => ({
          concept_id: ['limits_intro', 'derivatives_rules', 'integrals_intro'][i],
          name: `Step ${i + 1}`,
          subject: 'math',
          kind: 'lesson',
          mastery,
        })),
      },
    ],
  } as unknown as LearningPlan;
  const html = renderToStaticMarkup(createElement(DashboardContent, { displayName: 'Noa', plan }));
  return html.match(/<header[\s\S]*?<\/header>/)![0];
}
const count = (html: string, part: string) => html.split(part).length - 1;

it('draws the week as a path when there are several steps', () => {
  const html = openingBlock([0.9, 0.4, null]);
  expect(count(html, '<circle')).toBe(3);
  expect(count(html, 'Continue the lesson')).toBe(1);
  expect(html).toContain('/concept/derivatives_rules');
});

it('puts the button beside the title when the week has one step', () => {
  const html = openingBlock([null]);
  expect(html).not.toContain('<svg');
  expect(count(html, 'Start the lesson')).toBe(1);
  // Title block first, then the button as the second column.
  expect(html).toMatch(/minmax\(0,1fr\)_auto[^>]*><div>[\s\S]*<\/div><a href="[^"]*limits_intro"/);
});
