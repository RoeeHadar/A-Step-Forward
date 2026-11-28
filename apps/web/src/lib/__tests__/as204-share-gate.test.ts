/**
 * AS-204 (security): the share page, its generateMetadata and GET /api/progress/public-share serve a learner's stats only
 * under the /u/[username] rule (canSeeLearnerStats: completed learner profile, viewer is that learner or an accepted friend).
 * Anyone else gets exactly the unknown-id result: generic metadata + notFound (404, noindex) and a 404 from the API.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let viewer: string | null = null;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'en' }) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/lib/auth', () => ({ getAuthContext: async () => (viewer ? { userId: viewer } : null) }));
// AS-205: the share access path reads the viewer from the Clerk session (auth()).
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: viewer }) }));

type U = { clerk_user_id: string; role: 'learner' | 'educator'; profile_complete: boolean };
const USERS: Record<string, U> = {
  v: { clerk_user_id: 'v', role: 'learner', profile_complete: true },
  friend: { clerk_user_id: 'friend', role: 'learner', profile_complete: true },
  stranger: { clerk_user_id: 'stranger', role: 'learner', profile_complete: true },
  pending: { clerk_user_id: 'pending', role: 'learner', profile_complete: true },
  incomplete: { clerk_user_id: 'incomplete', role: 'learner', profile_complete: false },
  teacher: { clerk_user_id: 'teacher', role: 'educator', profile_complete: true },
};
const ACCEPTED = new Set(['v|friend', 'v|incomplete', 'v|teacher']);
const appUserCalls = vi.fn();
vi.mock('@/lib/social-db', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/social-db')>();
  return {
    ...real,
    getAppUser: async (id: string) => {
      appUserCalls(id);
      return (USERS[id] as unknown) ?? null;
    },
    areFriends: async (a: string, b: string) => ACCEPTED.has(`${a}|${b}`) || ACCEPTED.has(`${b}|${a}`),
  };
});
// Every id (including ones with no app_users row) has learner stats, so only the gate decides.
vi.mock('@/lib/neon-db', () => ({
  getPublicShareStats: async () => ({
    lessons_completed_count: 7,
    streak_days: 3,
    mastery_avg: 0.73,
    last_active_date: '2026-11-10T00:00:00.000Z',
    estimated_grade: 81,
    subject: 'math_5',
    subjects_studied: ['math'],
    week_activity: [true, false, true, false, true, false, true],
    activity_heatmap: [],
  }),
}));

type Meta = { title?: string | { absolute: string }; description?: string; openGraph?: { title?: string; description?: string } };
type PageMod = { generateMetadata: (a: unknown) => Promise<Meta>; default: (a: unknown) => Promise<unknown> };
const page = async () => (await import(/* @vite-ignore */ '@/' + 'app/progress/share/[userId]/page')) as PageMod;
const api = async () => (await import(/* @vite-ignore */ '@/' + 'app/api/progress/public-share/route')) as { GET: (r: Request) => Promise<Response> };
const args = (id: string) => ({ params: Promise.resolve({ userId: id }) });
const STAT = /Mastery: 73%/;

async function observe(id: string) {
  const p = await page();
  const m = await p.generateMetadata(args(id));
  const blob = `${typeof m.title === 'string' ? m.title : m.title?.absolute} ${m.description} ${m.openGraph?.title} ${m.openGraph?.description}`;
  let pageNotFound = false;
  try {
    await p.default(args(id));
  } catch (e) {
    pageNotFound = String((e as { digest?: string }).digest ?? e).includes('404');
  }
  const res = await (await api()).GET(new Request(`http://local/api/progress/public-share?userId=${encodeURIComponent(id)}`));
  return { metaStats: STAT.test(blob), blob, pageNotFound, apiStatus: res.status };
}

const VISIBLE: Array<[string, string | null]> = [
  ['friend', 'v'],
  ['v', 'v'],
];
const HIDDEN: Array<[string, string | null, string]> = [
  ['stranger', 'v', 'no friendship'],
  ['pending', 'v', 'pending request only'],
  ['incomplete', 'v', 'profile not complete'],
  ['teacher', 'v', 'not a learner'],
  ['nobody', 'v', 'no app_users row'],
  ['friend', null, 'anonymous viewer / crawler'],
];

describe('AS-204 share gate', () => {
  beforeEach(() => {
    viewer = null;
    appUserCalls.mockClear();
  });

  for (const [id, who] of VISIBLE) {
    it(`serves ${id} to viewer ${who}`, async () => {
      viewer = who;
      const o = await observe(id);
      expect(o.metaStats).toBe(true);
      expect(o.pageNotFound).toBe(false);
      expect(o.apiStatus).toBe(200);
    });
  }

  for (const [id, who, why] of HIDDEN) {
    it(`hides ${id} from ${who ?? 'anonymous'} (${why}) exactly like an unknown id`, async () => {
      viewer = who;
      const o = await observe(id);
      expect(o.metaStats).toBe(false);
      expect(o.pageNotFound).toBe(true);
      expect(o.apiStatus).toBe(404);
      viewer = 'v';
      const unknown = await (await page()).generateMetadata(args('zz-unknown'));
      viewer = who;
      const again = await (await page()).generateMetadata(args(id));
      expect(again.title).toEqual(unknown.title);
      expect(again.description).toEqual(unknown.description);
    });
  }

  it('canSeeLearnerStats is the /u/[username] rule, reused (not copied) by /u and the share access helper', async () => {
    const { canSeeLearnerStats } = await import('@/lib/social-db');
    const L = { role: 'learner' as const, profile_complete: true };
    expect(canSeeLearnerStats(L, true, false)).toBe(true);
    expect(canSeeLearnerStats(L, false, true)).toBe(true);
    expect(canSeeLearnerStats(L, false, false)).toBe(false);
    expect(canSeeLearnerStats({ ...L, profile_complete: false }, true, true)).toBe(false);
    expect(canSeeLearnerStats({ role: 'educator', profile_complete: true }, true, true)).toBe(false);
    expect(canSeeLearnerStats(null, true, true)).toBe(false);
    const src = (p: string) => readFileSync(join(__dirname, '..', '..', ...p.split('/')), 'utf8');
    expect(src('app/u/[username]/page.tsx')).toMatch(/canSeeLearnerStats\(user, isSelf, friends\)/);
    expect(src('lib/share-access.ts')).toMatch(/canSeeLearnerStats\(user, isSelf, friends\)/);
    expect(src('app/progress/share/[userId]/page.tsx')).toMatch(/cache\(\(userId: string\) => getVisibleShareStats\(userId\)\)/);
    expect(src('app/api/progress/public-share/route.ts')).toMatch(/getVisibleShareStats\(userId\)/);
    expect(src('app/progress/share/[userId]/page.tsx')).not.toMatch(/getPublicShareStats/);
    expect(src('app/api/progress/public-share/route.ts')).not.toMatch(/getPublicShareStats/);
  });
});
