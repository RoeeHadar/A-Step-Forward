import { redirect } from 'next/navigation';
import { getAuthContext } from '@/lib/auth';
import { ensureIdentityComplete, ensureLearnerNotTeacher } from '@/lib/identity-gate';
import { ensureOnboarded } from '@/lib/onboarding-gate';
import { AppMobileNav } from '@/components/app-mobile-nav';
import { SiteHeader } from '@/components/site-header';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  let auth;
  try {
    auth = await getAuthContext();
  } catch {
    redirect('/sign-in');
  }
  if (!auth) redirect('/sign-in');

  await ensureIdentityComplete(auth.userId, '/app');
  await ensureLearnerNotTeacher(auth.userId);
  await ensureOnboarded(auth.learnerId, '/app');

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader signedIn />
      <main className="min-w-0 flex-1 overflow-x-clip pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <div className="mx-auto w-full max-w-[75rem] px-5 py-8 lg:py-12">{children}</div>
      </main>
      <AppMobileNav />
    </div>
  );
}
