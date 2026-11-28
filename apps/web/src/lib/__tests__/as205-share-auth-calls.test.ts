/**
 * AS-205: the share access path (lib/share-access.ts: share page, its metadata, GET /api/progress/public-share) and /u/[username]
 * need only the viewer's id for the canSeeLearnerStats decision. They must take it from the Clerk session (auth()) and not from the
 * full auth helper (getAuthContext = auth() + currentUser() + the viewer's own app_users row). Counts calls per viewer type and checks
 * the access decisions (and /u markup) stay the same.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Record<string, number> = {};
const hit = (k: string) => {
  calls[k] = (calls[k] ?? 0) + 1;
};
let viewer: string | null = null;
let authFails = false;

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'en' }) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => {
    hit('clerk.auth');
    if (authFails) throw new Error('no session');
    return { userId: viewer };
  },
  currentUser: async () => {
    hit('clerk.currentUser');
    return viewer ? { id: viewer, firstName: 'V', publicMetadata: { role: 'learner' }, emailAddresses: [] } : null;
  },
  clerkClient: async () => {
    hit('clerk.clerkClient');
    return { users: { getUser: async () => null, updateUserMetadata: async () => null } };
  },
}));

type U = { clerk_user_id: string; role: 'learner' | 'educator'; username: string; real_name: string; about_me: string | null; profile_complete: boolean };
const USERS: Record<string, U> = {
  t: { clerk_user_id: 't', role: 'learner', username: 'tee', real_name: 'Tee', about_me: null, profile_complete: true },
  f: { clerk_user_id: 'f', role: 'learner', username: 'eff', real_name: 'Eff', about_me: null, profile_complete: true },
  n: { clerk_user_id: 'n', role: 'learner', username: 'enn', real_name: 'Enn', about_me: null, profile_complete: true },
  e: { clerk_user_id: 'e', role: 'educator', username: 'eee', real_name: 'Eee', about_me: 'Teacher', profile_complete: true },
};
const ACCEPTED = new Set(['f|t']);
vi.mock('@/lib/social-db', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/social-db')>();
  return {
    ...real,
    getAppUser: async (id: string) => {
      hit('db.getAppUser');
      return (USERS[id] as unknown) ?? null;
    },
    getAppUserByUsername: async (name: string) => {
      hit('db.getAppUserByUsername');
      return (Object.values(USERS).find((u) => u.username === name) as unknown) ?? null;
    },
    areFriends: async (a: string, b: string) => {
      hit('db.areFriends');
      return ACCEPTED.has(`${a}|${b}`) || ACCEPTED.has(`${b}|${a}`);
    },
    countTeacherStudents: async () => {
      hit('db.countTeacherStudents');
      return 2;
    },
  };
});
vi.mock('@/lib/neon-db', () => ({
  getPublicShareStats: async () => {
    hit('db.getPublicShareStats');
    return {
      lessons_completed_count: 7,
      streak_days: 3,
      mastery_avg: 0.73,
      last_active_date: '2026-11-10T00:00:00.000Z',
      estimated_grade: 81,
      subject: 'math_5',
      subjects_studied: ['math'],
      week_activity: [true, false, true, false, true, false, true],
      activity_heatmap: [{ date: '2026-11-10', count: 2 }],
    };
  },
}));

const reset = () => {
  for (const k of Object.keys(calls)) delete calls[k];
};
type Viewer = 'self' | 'friend' | 'non-friend' | 'anon';
const VIEWERS: Array<[Viewer, string | null]> = [
  ['self', 't'],
  ['friend', 'f'],
  ['non-friend', 'n'],
  ['anon', null],
];
// Expected per share-access call (patch): one session read, the learner's row, the friendship check for other signed-in learners.
const SHARE: Record<Viewer, { calls: Record<string, number>; visible: boolean }> = {
  self: { calls: { 'clerk.auth': 1, 'db.getAppUser': 1, 'db.getPublicShareStats': 1 }, visible: true },
  friend: { calls: { 'clerk.auth': 1, 'db.getAppUser': 1, 'db.areFriends': 1, 'db.getPublicShareStats': 1 }, visible: true },
  'non-friend': { calls: { 'clerk.auth': 1, 'db.getAppUser': 1, 'db.areFriends': 1 }, visible: false },
  anon: { calls: { 'clerk.auth': 1 }, visible: false },
};
const UPAGE: Record<Viewer, { calls: Record<string, number>; stats: boolean; friendLink: boolean }> = {
  self: { calls: { 'db.getAppUserByUsername': 1, 'clerk.auth': 1, 'db.getPublicShareStats': 1 }, stats: true, friendLink: false },
  friend: { calls: { 'db.getAppUserByUsername': 1, 'clerk.auth': 1, 'db.areFriends': 1, 'db.getPublicShareStats': 1 }, stats: true, friendLink: false },
  'non-friend': { calls: { 'db.getAppUserByUsername': 1, 'clerk.auth': 1, 'db.areFriends': 1 }, stats: false, friendLink: true },
  anon: { calls: { 'db.getAppUserByUsername': 1, 'clerk.auth': 1 }, stats: false, friendLink: false },
};

async function renderU(username: string) {
  const mod = (await import(/* @vite-ignore */ '@/' + 'app/u/[username]/page')) as { default: (a: unknown) => Promise<unknown> };
  const el = await mod.default({ params: Promise.resolve({ username }) });
  const { renderToStaticMarkup } = await import('react-dom/server');
  return renderToStaticMarkup(el as never);
}

describe('AS-205 share access + /u use the Clerk session, not the full auth helper', () => {
  beforeEach(() => {
    viewer = null;
    authFails = false;
    reset();
  });

  for (const [vt, who] of VIEWERS) {
    it(`share access as ${vt}: session-only viewer lookup, same decision`, async () => {
      const { getVisibleShareStats } = await import('@/lib/share-access');
      viewer = who;
      const stats = await getVisibleShareStats('t');
      expect(stats != null).toBe(SHARE[vt].visible);
      expect(calls).toEqual(SHARE[vt].calls);
    });

    it(`/u/[username] (learner) as ${vt}: session-only viewer lookup, same page`, async () => {
      viewer = who;
      const html = await renderU('tee');
      expect(html.includes('High-level progress')).toBe(UPAGE[vt].stats);
      expect(html.includes('Go to Friends to send a request')).toBe(UPAGE[vt].friendLink);
      expect(html.includes('Your high-level progress appears here for friends.')).toBe(false);
      expect(calls).toEqual(UPAGE[vt].calls);
    });
  }

  it('/u/[username] (educator) as self vs others: back link only for self, no full user fetch', async () => {
    viewer = 'e';
    const self = await renderU('eee');
    expect(self).toContain('Back to teacher home');
    expect(calls).toEqual({ 'db.getAppUserByUsername': 1, 'clerk.auth': 1, 'db.countTeacherStudents': 1 });
    reset();
    viewer = 'n';
    const other = await renderU('eee');
    expect(other).not.toContain('Back to teacher home');
    expect(calls).toEqual({ 'db.getAppUserByUsername': 1, 'clerk.auth': 1, 'db.countTeacherStudents': 1 });
  });

  it('a failing session read is treated as signed out (as the helper was)', async () => {
    authFails = true;
    viewer = 't';
    const { getVisibleShareStats } = await import('@/lib/share-access');
    expect(await getVisibleShareStats('t')).toBeNull();
    const html = await renderU('tee');
    expect(html).not.toContain('High-level progress');
    expect(html).not.toContain('Go to Friends');
    authFails = false;
  });
});
