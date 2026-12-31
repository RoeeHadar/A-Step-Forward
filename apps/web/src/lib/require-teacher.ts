import 'server-only';
import { redirect } from 'next/navigation';
import { getAuthContext, requireRole } from '@/lib/auth';
import { ensureIdentityComplete } from '@/lib/identity-gate';

/** The signed-in teacher's id. Sends anyone else to their own page. */
export async function requireTeacher(path: string): Promise<string> {
  const auth = await getAuthContext();
  if (!auth) redirect('/sign-in');
  await ensureIdentityComplete(auth.userId, path);
  try {
    requireRole(auth, ['educator', 'admin']);
  } catch {
    redirect('/app');
  }
  return auth.userId;
}
