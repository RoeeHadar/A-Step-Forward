/**
 * AS-203: (1) deriveSubjectFromProfile returns the learner's real subject: a physics-only learner (subjects physics /
 * bagrut_physics, no math) is hs_physics whatever points_group holds; math and math+physics learners keep math_<units>.
 * (2) Every count string on the share page (body + metadata) and the progress page (dashboard, streak card, heatmap) uses
 * the singular for 1 and the plural otherwise, in HE and EN (checked at 0, 1, 2, 11).
 * With AS203_CENSUS_OUT set, the rendered phrases are also written as a CSV (census for RESULTS.md).
 */
import { writeFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveSubjectFromProfile } from '@/lib/learner-enrollment';
import type { LearnerProfileRow } from '@/lib/neon-db';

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
let shareStats: Record<string, unknown> | null = null;
vi.mock('@/lib/share-access', () => ({ getVisibleShareStats: async () => shareStats }));

const profile = (subjects: string[], points_group: string | null): LearnerProfileRow =>
  ({ learner_id: 'x', goal: 'g', points_group, subjects, personality_profile: null }) as unknown as LearnerProfileRow;

// Same matrix as the AS-203 seed (subjects x points group -> real subject).
const SUBJECTS: Array<[string[], string | null, string]> = [
  [['math'], '3pt', 'math_3'], [['math'], '4pt', 'math_4'], [['math'], '5pt', 'math_5'], [['math'], null, 'math_5'],
  [['physics'], 'hs_physics', 'hs_physics'], [['physics'], '3pt', 'hs_physics'], [['physics'], '4pt', 'hs_physics'],
  [['physics'], '5pt', 'hs_physics'], [['physics'], null, 'hs_physics'], [['bagrut_physics'], '5pt', 'hs_physics'],
  [['math', 'physics'], '3pt', 'math_3'], [['math', 'physics'], '4pt', 'math_4'], [['math', 'physics'], '5pt', 'math_5'],
];

const text = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
const stats = (n: number) => ({
  lessons_completed_count: n, streak_days: n, mastery_avg: 0.73, last_active_date: '2026-11-10T00:00:00.000Z', estimated_grade: 81,
  subject: 'math_5', subjects_studied: ['math'], week_activity: [true, false, true, false, true, false, true], activity_heatmap: [],
});
const ago = (days: number) => new Date(Date.now() - days * 86400000 - 3600000).toISOString();

type Form = { he: [string, RegExp]; en?: [string, RegExp] };
// [plural noun, singular pattern for 1]
const DAYS: Form = { he: ['ימים', /(^|\D)1 יום(?!ים)|יום אחד|יום 1(?!\d)|לפני יום/], en: ['days', /\b1 day\b|\b1d ago/] };
const LESSONS: Form = { he: ['שיעורים', /שיעור אחד|(^|\D)1 שיעור(?!ים)/], en: ['lessons', /\b1 lesson\b/] };
const SKILLS: Form = { he: ['מיומנויות', /מיומנות אחת|(^|\D)1 מיומנות(?!ות)/], en: ['atoms', /\b1 atom\b/] };
const ACTIONS: Form = { he: ['פעולות', /פעולה אחת|(^|\D)1 פעולה(?!ות)/], en: ['actions', /\b1 action\b/] };

async function render(id: string, n: number): Promise<string> {
  if (id.startsWith('share_body')) {
    shareStats = stats(n);
    const Page = (await import(/* @vite-ignore */ '@/' + 'app/progress/share/[userId]/page')).default as (a: unknown) => Promise<ReactElement>;
    const main = text(await Page({ params: Promise.resolve({ userId: 'u' }) }));
    return main;
  }
  if (id.startsWith('share_meta')) {
    const { shareMetadataText } = await import('@/lib/share-summary');
    const m = shareMetadataText(stats(n) as never, locale);
    return id === 'share_meta_title_lessons' ? m.title : m.description;
  }
  if (id.startsWith('progress_dash')) {
    const { ProgressDashboard } = await import('@/components/progress-dashboard');
    const snapshot = {
      streak: { current_days: id === 'progress_dash_streak_days' ? n : 37, longest_days: 0, last_active: null, active_today: false, active_days_last_30: 0 },
      total_minutes: 0, total_xp: 37, level: 1, xp_into_level: 37, xp_to_next: 63, lessons_completed: 37, avg_mastery: 0.6,
      atoms_practiced: id === 'progress_dash_skills' ? n : 37, concepts: [], daily_activity: [], recent_activity: [],
      weekly_recap: { week_start: '2026-11-16', week_end: '2026-11-22', chat_turns: 0, concepts_touched: 0, atoms_practiced: 0, mastery_gain: 0, best_day: null },
    };
    const progress = { streak_days: id === 'progress_dash_streak_days' ? n : 37, lessons_completed: 37,
      concepts: [{ concept_id: 'c', concept_name: 'C', current_score: 0.6 }] };
    // AS-206: the count strings come from the server page (progressCounts), as on /app/progress.
    const { progressCounts } = await import('@/lib/progress-count-text');
    return text(createElement(ProgressDashboard, { progress: progress as never, snapshot: snapshot as never, counts: progressCounts(snapshot as never) }));
  }
  if (id.startsWith('progress_streakcard')) {
    const { LearnerStreakCard } = await import('@/components/learner-streak-card');
    const streak = { current_days: id === 'progress_streakcard_days' ? n : 37, longest_days: 37, last_active: null, active_today: false, active_days_last_30: 37 };
    const activity = id === 'progress_streakcard_relative_days' ? [{ kind: 'chat', agent: null, concept_id: null, detail: 'x', created_at: ago(n) }] : [];
    const { progressCounts } = await import('@/lib/progress-count-text');
    const recent = progressCounts({ streak, atoms_practiced: 0, weekly_recap: { best_day: null }, recent_activity: activity } as never)[locale].recent;
    return text(createElement(LearnerStreakCard, { streak: streak as never, activity: activity as never, recent }));
  }
  const { ActivityHeatmap } = await import('@/components/activity-heatmap');
  const daily = id === 'progress_heatmap_intensity' ? [{ date: '2026-11-17', count: n }] : [{ date: '2026-11-17', count: 37 }];
  const weekly = { week_start: '2026-11-16', week_end: '2026-11-22', chat_turns: 37, concepts_touched: 37, atoms_practiced: 37, mastery_gain: 37,
    best_day: { date: '2026-11-17', count: id === 'progress_heatmap_best_day' ? n : 37 } };
  const { progressCounts } = await import('@/lib/progress-count-text');
  const bestDay = progressCounts({ streak: { current_days: 0 }, atoms_practiced: 0, weekly_recap: weekly, recent_activity: [] } as never)[locale].bestDay;
  return renderToStaticMarkup(createElement(ActivityHeatmap, { daily, weekly, bestDay })).replace(/&#x27;/g, "'");
}

// [id, form, counts it applies to]
const STRINGS: Array<[string, Form, number[]]> = [
  ['share_body_days', DAYS, [0, 1, 2, 11]], ['share_body_lessons', LESSONS, [0, 1, 2, 11]],
  ['share_meta_title_lessons', LESSONS, [0, 1, 2, 11]], ['share_meta_desc_days', DAYS, [0, 1, 2, 11]], ['share_meta_desc_lessons', LESSONS, [0, 1, 2, 11]],
  ['progress_dash_streak_days', DAYS, [0, 1, 2, 11]], ['progress_dash_skills', SKILLS, [0, 1, 2, 11]],
  ['progress_streakcard_days', DAYS, [0, 1, 2, 11]], ['progress_streakcard_relative_days', { he: DAYS.he }, [1, 2, 11]],
  ['progress_heatmap_intensity', ACTIONS, [1, 2, 11]], ['progress_heatmap_best_day', ACTIONS, [1, 2, 11]],
];
const judge = (t: string, n: number, [plural, one]: [string, RegExp]) =>
  n === 1 ? !new RegExp(`(^|\\D)1 ${plural}`).test(t) && one.test(t) : new RegExp(`(^|\\D)${n} ${plural}`).test(t);

describe('AS-203 deriveSubjectFromProfile', () => {
  for (const [subjects, pg, want] of SUBJECTS) {
    it(`${subjects.join('+')} / ${pg ?? 'none'} -> ${want}`, () => {
      expect(deriveSubjectFromProfile(profile(subjects, pg))).toBe(want);
    });
  }
  it('null profile keeps the math_5 default', () => {
    expect(deriveSubjectFromProfile(null)).toBe('math_5');
  });
});

describe('AS-203 count strings: singular for 1, plural otherwise', () => {
  const rows: string[] = ['string_id,locale,count,expected_form,right,phrase'];
  beforeEach(() => {
    shareStats = null;
  });
  for (const [id, form, counts] of STRINGS) {
    for (const loc of ['he', 'en'] as const) {
      const f = form[loc];
      if (!f) continue;
      it(`${id} ${loc}`, async () => {
        locale = loc;
        const bad: number[] = [];
        for (const n of counts) {
          const t = await render(id, n);
          const ok = judge(t, n, f);
          const m = new RegExp(`(?:\\S+ ){0,3}(?:(?:^|\\D)${n} ${f[0]}|${f[1].source})(?: \\S+)?`).exec(t);
          rows.push([id, loc, n, n === 1 ? 'singular' : 'plural', ok ? 1 : 0, JSON.stringify((m?.[0] ?? '').trim())].join(','));
          if (!ok) bad.push(n);
        }
        if (process.env.AS203_CENSUS_OUT) writeFileSync(process.env.AS203_CENSUS_OUT, rows.join('\n') + '\n');
        expect(bad, `${id} ${loc} wrong form at counts`).toEqual([]);
      });
    }
  }
});
