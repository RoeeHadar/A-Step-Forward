/**
 * AS-206: the /app/progress count strings (AS-203 singular/plural wording) are chosen in the server page and passed to the client
 * components as props. Same text at every count; the client components carry no count templates or plural selection.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(join(__dirname, '..', '..', ...p.split('/')), 'utf8');
const mod = async () => import(/* @vite-ignore */ '@/' + 'lib/progress-count-text') as Promise<typeof import('@/lib/progress-count-text')>;
const NOW = Date.parse('2026-11-17T12:00:00Z');
const ago = (days: number, hours = 3) => new Date(NOW - (days * 24 + hours) * 3600_000).toISOString();
const snap = (n: number, activity: Array<{ created_at: string }> = []) => ({
  streak: { current_days: n, longest_days: n, last_active: null, active_today: false, active_days_last_30: n },
  atoms_practiced: n,
  weekly_recap: { week_start: '', week_end: '', chat_turns: n, concepts_touched: 0, atoms_practiced: n, mastery_gain: 0, best_day: n ? { date: '2026-11-17', count: n } : null },
  recent_activity: activity.map((a) => ({ kind: 'chat', agent: null, concept_id: null, detail: 'x', ...a })),
});

// Exactly the AS-203 strings (p-as203 client components), per count.
const EXPECT: Record<number, { he: [string, string, string | null]; en: [string, string, string | null] }> = {
  0: { he: ['ימים', '0 מיומנויות שתורגלו', null], en: ['days', '0 atoms practiced', null] },
  1: { he: ['יום', 'מיומנות אחת שתורגלה', 'פעולה אחת'], en: ['day', '1 atom practiced', '1 action'] },
  2: { he: ['ימים', '2 מיומנויות שתורגלו', '2 פעולות'], en: ['days', '2 atoms practiced', '2 actions'] },
  11: { he: ['ימים', '11 מיומנויות שתורגלו', '11 פעולות'], en: ['days', '11 atoms practiced', '11 actions'] },
};

describe('AS-206 progress count strings are computed on the server', () => {
  for (const n of [0, 1, 2, 11]) {
    it(`streak unit, skills and best-day text at ${n} (HE + EN) match AS-203`, async () => {
      const { progressCounts } = await mod();
      const c = progressCounts(snap(n) as never, NOW);
      for (const loc of ['he', 'en'] as const) {
        expect([c[loc].streakUnit, c[loc].skills, c[loc].bestDay]).toEqual(EXPECT[n]![loc]);
      }
    });
  }

  it('relative times match AS-203 (just now / minutes / hours / 1 day / N days), first 6 items only', async () => {
    const { progressCounts } = await mod();
    const items = [
      { created_at: new Date(NOW - 20_000).toISOString() },
      { created_at: new Date(NOW - 5 * 60_000).toISOString() },
      { created_at: ago(0) },
      { created_at: ago(1) },
      { created_at: ago(2) },
      { created_at: ago(11) },
      { created_at: ago(12) },
    ];
    const c = progressCounts(snap(1, items) as never, NOW);
    expect(c.he.recent).toEqual(['עכשיו', 'לפני 5 ד׳', 'לפני 3 ש׳', 'לפני יום', 'לפני 2 ימים', 'לפני 11 ימים']);
    expect(c.en.recent).toEqual(['just now', '5m ago', '3h ago', '1d ago', '2d ago', '11d ago']);
    expect(progressCounts(null, NOW).he).toEqual({ streakUnit: 'ימים', skills: '0 מיומנויות שתורגלו', bestDay: null, recent: [] });
  });

  it('the server page computes the strings and the client components only render them', () => {
    expect(src('app/(app)/app/progress/page.tsx')).toMatch(/counts=\{progressCounts\(snap\)\}/);
    const dash = src('components/progress-dashboard.tsx');
    expect(dash).toMatch(/\{c\.streakUnit\}/);
    expect(dash).toMatch(/\$\{c\.skills\}/);
    expect(dash).not.toMatch(/=== 1/);
    expect(dash).not.toMatch(/מיומנויות שתורגלו|atoms practiced/);
    const card = src('components/learner-streak-card.tsx');
    expect(card).toMatch(/\{recent\[i\]\}/);
    expect(card).not.toMatch(/relativeTime|לפני|ago`/);
    const heat = src('components/activity-heatmap.tsx');
    expect(heat).toMatch(/\$\{bestDay\}/);
    expect(heat).not.toMatch(/day_count/);
    expect(src('lib/progress-count-text.ts')).toMatch(/^import 'server-only';/);
  });
});
