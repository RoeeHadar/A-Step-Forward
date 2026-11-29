import 'server-only';
import { auth } from '@clerk/nextjs/server';
import { getPublicShareStats, type PublicShareStats } from '@/lib/neon-db';
import { areFriends, canSeeLearnerStats, getAppUser } from '@/lib/social-db';

/**
 * AS-204: the /u/[username] stats rule (canSeeLearnerStats) for a learner id and the current viewer: self or accepted friend,
 * learner role, completed profile. Anonymous viewers (and crawlers) never qualify.
 */
export async function viewerCanSeeLearnerStats(learnerId: string, viewerId: string | null | undefined): Promise<boolean> {
  if (!viewerId || !learnerId.trim()) return false;
  const user = await getAppUser(learnerId);
  if (!user) return false;
  const isSelf = viewerId === user.clerk_user_id;
  const friends = user.role === 'learner' && !isSelf ? await areFriends(viewerId, user.clerk_user_id) : isSelf;
  return canSeeLearnerStats(user, isSelf, friends);
}

/**
 * AS-205: the viewer's Clerk user id from the session only. The stats rule needs nothing else, so the share path skips the full
 * auth helper (getAuthContext: currentUser() + the viewer's own app_users row). A failing session read counts as signed out.
 */
export async function getViewerId(): Promise<string | null> {
  const session = await auth().catch(() => null);
  return session?.userId ?? null;
}

/**
 * Share-page / public-share API loader: the learner's public share stats, or null when the viewer may not see them.
 * null is exactly the unknown-id result, so callers answer 404 (page: notFound + generic metadata, API: 404 JSON).
 */
export async function getVisibleShareStats(userId: string): Promise<PublicShareStats | null> {
  if (!(await viewerCanSeeLearnerStats(userId, await getViewerId()))) return null;
  return getPublicShareStats(userId);
}
