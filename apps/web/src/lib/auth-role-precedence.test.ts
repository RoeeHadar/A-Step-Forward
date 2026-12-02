/**
 * AS-232: execute the real auth.ts helpers (AS-230 auth 0/12 — existing tests
 * mock or bypass the module). Clerk and social-db are in-memory placeholders;
 * no secrets, no network, auth.ts itself is not mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Role = 'learner' | 'educator' | 'admin' | 'parent';

const st = vi.hoisted(() => ({
  userId: 'user-1' as string | null,
  metaRole: 'learner' as Role | undefined,
  clerkMeta: 'learner' as string | undefined,
  appUser: null as null | {
    clerk_user_id: string;
    role: string;
    username: string;
    real_name: string;
  },
  updateCalls: [] as Array<{ id: string; body: unknown }>,
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: st.userId }),
  currentUser: async () =>
    st.userId
      ? {
          id: st.userId,
          firstName: 'Ada',
          username: 'ada',
          publicMetadata: { role: st.metaRole },
          emailAddresses: [{ emailAddress: 'ada@example.test' }],
        }
      : null,
  clerkClient: async () => ({
    users: {
      getUser: async () => ({ publicMetadata: { role: st.clerkMeta } }),
      updateUserMetadata: async (id: string, body: unknown) => {
        st.updateCalls.push({ id, body });
      },
    },
  }),
}));

vi.mock('@/lib/social-db', () => ({
  getAppUser: async () => st.appUser,
  toSocialRole: (role: string | undefined) => (role === 'educator' ? 'educator' : 'learner'),
}));

import { getAuthContext, requireRole, syncClerkRole } from './auth';

function appUser(role: string) {
  return {
    clerk_user_id: 'user-1',
    role,
    username: 'ada',
    real_name: 'Ada',
  };
}

describe('getAuthContext role precedence (AS-232)', () => {
  beforeEach(() => {
    st.userId = 'user-1';
    st.metaRole = 'learner';
    st.clerkMeta = 'learner';
    st.appUser = null;
    st.updateCalls = [];
  });

  it('returns null when the session has no userId', async () => {
    st.userId = null;
    expect(await getAuthContext()).toBeNull();
  });

  it('returns a context when a session userId is present', async () => {
    const ctx = await getAuthContext();
    expect(ctx).not.toBeNull();
    expect(ctx!.userId).toBe('user-1');
    expect(ctx!.role).toBe('learner');
  });

  it('lets Clerk admin win over an educator app_users row', async () => {
    st.metaRole = 'admin';
    st.appUser = appUser('educator');
    expect((await getAuthContext())!.role).toBe('admin');
  });

  it('lets Clerk parent win over an educator app_users row', async () => {
    st.metaRole = 'parent';
    st.appUser = appUser('educator');
    expect((await getAuthContext())!.role).toBe('parent');
  });

  it('uses educator when app_users says educator and metadata is learner', async () => {
    st.metaRole = 'learner';
    st.appUser = appUser('educator');
    expect((await getAuthContext())!.role).toBe('educator');
  });

  it('uses educator when metadata says educator', async () => {
    st.metaRole = 'educator';
    st.appUser = appUser('learner');
    expect((await getAuthContext())!.role).toBe('educator');
  });

  it('defaults to learner when both sides are learner', async () => {
    st.metaRole = 'learner';
    st.appUser = appUser('learner');
    expect((await getAuthContext())!.role).toBe('learner');
  });
});

describe('requireRole (AS-232)', () => {
  const ctx = {
    userId: 'user-1',
    learnerId: 'user-1',
    role: 'learner' as const,
    displayName: 'Ada',
    socialRole: 'learner' as const,
    username: 'ada',
    realName: 'Ada',
  };

  it('does not throw when the role is allowed', () => {
    expect(() => requireRole(ctx, ['learner', 'educator'])).not.toThrow();
  });

  it('throws Forbidden when the role is not allowed', () => {
    expect(() => requireRole(ctx, ['admin'])).toThrow(/Forbidden/);
  });
});

describe('syncClerkRole (AS-232)', () => {
  beforeEach(() => {
    st.updateCalls = [];
    st.clerkMeta = 'learner';
  });

  it('does not demote an existing Clerk admin', async () => {
    st.clerkMeta = 'admin';
    await syncClerkRole('user-1', 'educator');
    expect(st.updateCalls).toEqual([]);
  });

  it('updates metadata when the Clerk user is not an admin', async () => {
    st.clerkMeta = 'learner';
    await syncClerkRole('user-1', 'educator');
    expect(st.updateCalls).toHaveLength(1);
    expect(st.updateCalls[0]!.id).toBe('user-1');
  });
});
