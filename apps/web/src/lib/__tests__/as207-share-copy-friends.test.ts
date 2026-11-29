/**
 * AS-207: since AS-204 a share link opens only for the learner and accepted friends (canSeeLearnerStats). The UI must not
 * promise anyone else access: the /app/progress Share button and its toast name friends only (no parent / teacher), and the
 * share metadata a denied viewer, link preview or crawler gets (hidden/unknown id) states the friends-only audience. HE + EN.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

let locale: 'he' | 'en' = 'he';
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: locale }) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/hooks/use-language-preference', () => ({ useLanguagePreference: () => [locale, () => {}] }));
vi.mock('@/providers/i18n-provider', async () => {
  const { getMessages } = await import('@/i18n/messages');
  return { useI18n: () => ({ messages: getMessages(locale), locale }) };
});
vi.mock('@/components/animated-counter', () => ({ AnimatedCounter: ({ end }: { end: number }) => String(end) }));
vi.mock('@/components/info-tip', () => ({ InfoTip: () => null }));
vi.mock('@asf/ui', () => ({ cn: (...c: unknown[]) => c.filter(Boolean).join(' ') }));
vi.mock('@asf/ui/button', async () => { const { createElement: h } = await import('react'); return { Button: (p: { children?: unknown }) => h('button', null, p.children as never) }; });
vi.mock('@asf/ui/badge', async () => { const { createElement: h } = await import('react'); return { Badge: (p: { children?: unknown }) => h('span', null, p.children as never) }; });
vi.mock('@asf/ui/card', async () => {
  const { createElement: h } = await import('react');
  const Box = (p: { children?: unknown }) => h('div', null, p.children as never);
  return { Card: Box, CardContent: Box, CardHeader: Box, CardTitle: Box };
});
vi.mock('recharts', () => {
  const Box = () => null;
  return { ResponsiveContainer: Box, BarChart: Box, Bar: Box, XAxis: Box, YAxis: Box, Tooltip: Box, CartesianGrid: Box, LineChart: Box, Line: Box, AreaChart: Box, Area: Box, Cell: Box, Legend: Box };
});
vi.mock('@/lib/share-access', () => ({ getVisibleShareStats: async () => null }));

const SRC = join(__dirname, '..', '..');
const PARENT_TEACHER = /parent|teacher|הור[הי]|מור[הי]/i;
const FRIENDS = { he: /חברים/, en: /friends/i };

// The share button .. toast block of the dashboard (same window the AS-207 census reads).
function shareBlock(): string[] {
  const src = readFileSync(join(SRC, 'components/progress-dashboard.tsx'), 'utf8');
  const start = src.indexOf('handleShareProgress()}');
  const end = src.indexOf('<div className="grid gap-4 sm:grid-cols-3">');
  expect(start).toBeGreaterThan(0);
  return [...src.slice(start, end).matchAll(/'([^']*)'/g)].map((m) => m[1]!).filter((s) => /[A-Z\u0590-\u05FF]/.test(s));
}

describe('AS-207 share copy promises friends-only access', () => {
  it('dashboard Share button + toast literals: no parent/teacher, every one names friends (HE + EN)', () => {
    const lits = shareBlock();
    const he = lits.filter((s) => /[\u0590-\u05FF]/.test(s));
    const en = lits.filter((s) => !/[\u0590-\u05FF]/.test(s));
    expect(he).toHaveLength(2);
    expect(en).toHaveLength(2);
    for (const s of lits) expect(s, s).not.toMatch(PARENT_TEACHER);
    for (const s of he) expect(s, s).toMatch(FRIENDS.he);
    for (const s of en) expect(s, s).toMatch(FRIENDS.en);
  });

  it.each(['he', 'en'] as const)('rendered /app/progress Share button names friends (%s)', async (l) => {
    locale = l;
    const { ProgressDashboard } = await import('@/components/progress-dashboard');
    const { progressCounts } = await import('@/lib/progress-count-text');
    const snapshot = {
      streak: { current_days: 2, longest_days: 2, last_active: null, active_today: false, active_days_last_30: 2 },
      total_minutes: 0, total_xp: 0, level: 1, xp_into_level: 0, xp_to_next: 100, lessons_completed: 0, avg_mastery: 0.5,
      atoms_practiced: 2, concepts: [], daily_activity: [], recent_activity: [],
      weekly_recap: { week_start: '2026-11-16', week_end: '2026-11-22', chat_turns: 0, concepts_touched: 0, atoms_practiced: 0, mastery_gain: 0, best_day: null },
    };
    const progress = { streak_days: 2, lessons_completed: 0, concepts: [{ concept_id: 'c', concept_name: 'C', current_score: 0.5 }] };
    const html = renderToStaticMarkup(createElement(ProgressDashboard, { progress: progress as never, snapshot: snapshot as never, counts: progressCounts(snapshot as never), userId: 'user_x' }));
    const button = (/<button>([\s\S]*?)<\/button>/.exec(html) || [])[1]?.replace(/<[^>]+>/g, '').trim() ?? '';
    expect(button).toBe(l === 'he' ? 'שתפו עם החברים שלכם' : 'Share with your friends');
    expect(html).not.toMatch(PARENT_TEACHER);
  });

  it.each(['he', 'en'] as const)('share metadata for a denied viewer states friends-only (%s)', async (l) => {
    locale = l;
    const { generateMetadata } = await import(/* @vite-ignore */ '@/' + 'app/progress/share/[userId]/page');
    const m = (await generateMetadata({ params: Promise.resolve({ userId: 'user_hidden' }) })) as { title?: unknown; description?: string | null };
    const title = typeof m.title === 'string' ? m.title : JSON.stringify(m.title);
    for (const s of [title, m.description ?? '']) {
      expect(s, s).toMatch(FRIENDS[l]);
      expect(s, s).not.toMatch(PARENT_TEACHER);
    }
  });
});
