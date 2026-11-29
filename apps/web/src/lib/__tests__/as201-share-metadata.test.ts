/**
 * AS-201 (share-page SEO): each public progress share gets its own title + description in EN and HE, built only from the
 * fields the share page already renders (mastery %, lessons, studying days, last active, estimated grade + course), never
 * the user id; generateMetadata and the page read the share through ONE React-cached loader (no extra DB query).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let cookieLocale: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookieLocale ? { value: cookieLocale } : undefined) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));

type Stats = {
  lessons_completed_count: number;
  streak_days: number;
  mastery_avg: number;
  last_active_date: string | null;
  estimated_grade: number | null;
  subject: string | null;
  subjects_studied: string[];
  week_activity: boolean[];
  activity_heatmap: Array<{ date: string; count: number }>;
};
const mk = (o: Partial<Stats>): Stats => ({
  lessons_completed_count: 0,
  streak_days: 0,
  mastery_avg: 0,
  last_active_date: '2026-11-10T00:00:00.000Z',
  estimated_grade: null,
  subject: null,
  subjects_studied: ['secret_subject_list'],
  week_activity: [true, false, false, true, false, false, true],
  activity_heatmap: [{ date: '2026-11-01', count: 99 }],
  ...o,
});
const SHARES: Record<string, Stats> = {
  user_secret_a: mk({ lessons_completed_count: 12, streak_days: 5, mastery_avg: 0.86, estimated_grade: 92, subject: 'math_5' }),
  user_secret_b: mk({ lessons_completed_count: 6, streak_days: 2, mastery_avg: 0.72, estimated_grade: 78, subject: 'math_4' }),
  user_secret_c: mk({ lessons_completed_count: 9, streak_days: 0, mastery_avg: 0.58, estimated_grade: null, subject: 'math_3' }),
  user_secret_d: mk({ lessons_completed_count: 4, streak_days: 1, mastery_avg: 0.91, estimated_grade: 95, subject: 'hs_physics' }),
  user_secret_e: mk({ lessons_completed_count: 14, streak_days: 3, mastery_avg: 0.66, estimated_grade: 70, subject: 'math_5' }),
};
const loader = vi.fn(async (id: string) => SHARES[id] ?? null);
vi.mock('@/lib/neon-db', () => ({ getPublicShareStats: (id: string) => loader(id) }));
// AS-204: the share gate (lib/share-access) is not under test here; this test's viewer may see every share.
vi.mock('@/lib/share-access', () => ({ getVisibleShareStats: (id: string) => loader(id) }));

type Meta = { title?: string | { absolute: string }; description?: string; openGraph?: { title?: string; description?: string } };
const titleOf = (m: Meta) => (typeof m.title === 'string' ? m.title : m.title?.absolute);
const PAGE = 'app/progress/share/[userId]/page';
const load = async () =>
  (await import(/* @vite-ignore */ '@/' + PAGE)) as { generateMetadata: (a: unknown) => Promise<Meta> };
const metaOf = async (id: string) => (await load()).generateMetadata({ params: Promise.resolve({ userId: id }) });

describe('AS-201 share page metadata', () => {
  beforeEach(() => {
    cookieLocale = undefined;
    loader.mockClear();
  });

  for (const locale of ['en', 'he'] as const) {
    it(`${locale}: distinct title and description per share, from public fields only`, async () => {
      cookieLocale = locale;
      const ids = Object.keys(SHARES);
      const metas = await Promise.all(ids.map(metaOf));
      const titles = new Set(metas.map(titleOf));
      const descs = new Set(metas.map((m) => m.description));
      expect(titles.size).toBe(ids.length);
      expect(descs.size).toBe(ids.length);
      metas.forEach((m, i) => {
        const id = ids[i] as string;
        const s = SHARES[id] as Stats;
        const blob = `${titleOf(m)} ${m.description} ${m.openGraph?.title} ${m.openGraph?.description}`;
        expect(blob).not.toContain(id);
        expect(blob).not.toMatch(/secret|@|99/);
        expect(blob).toContain(`${Math.round(s.mastery_avg * 100)}%`);
        expect(blob).toContain(String(s.lessons_completed_count));
        expect(m.openGraph?.title).toContain(titleOf(m) as string);
        expect(m.openGraph?.description).toBe(m.description);
        if (locale === 'he') expect(titleOf(m)).toMatch(/^דו״ח התקדמות/);
        else expect(titleOf(m)).toMatch(/^Progress Report/);
      });
    });
  }

  it('unknown share falls back to the generic share copy', async () => {
    cookieLocale = 'en';
    const m = await metaOf('nobody');
    expect(titleOf(m)).toBeTruthy();
    expect(titleOf(m)).not.toContain('nobody');
  });

  it('generateMetadata and the page share one React-cached loader (no extra DB query)', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'app', 'progress', 'share', '[userId]', 'page.tsx'), 'utf8');
    expect(src).toMatch(/const loadShare = cache\(/);
    expect(src.match(/getVisibleShareStats\(/g)?.length).toBe(1);
    expect(src.match(/await loadShare\(userId\)/g)?.length).toBe(2);
  });
});
