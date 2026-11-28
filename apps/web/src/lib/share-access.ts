import 'server-only';
import { getAuthContext } from '@/lib/auth';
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
 * Share-page / public-share API loader: the learner's public share stats, or null when the viewer may not see them.
 * null is exactly the unknown-id result, so callers answer 404 (page: notFound + generic metadata, API: 404 JSON).
 */
export async function getVisibleShareStats(userId: string): Promise<PublicShareStats | null> {
  const auth = await getAuthContext().catch(() => null);
  if (!(await viewerCanSeeLearnerStats(userId, auth?.userId))) return null;
  return getPublicShareStats(userId);
}
