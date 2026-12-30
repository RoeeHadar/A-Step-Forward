import { auth } from '@clerk/nextjs/server';
import { cn } from '@asf/ui';
import { AppMobileNav } from '@/components/app-mobile-nav';
import { SiteHeader } from '@/components/site-header';

/**
 * Public-or-signed-in chrome for routes that must stay reachable without
 * onboarding (`/learn`, week quiz, persona settings). Signed-in learners also
 * get the phone bottom bar; guests only get the site header.
 */
export async function OptionalAppShell({ children }: { children: React.ReactNode }) {
  const { userId } = await auth();
  const signedIn = Boolean(userId);

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader signedIn={signedIn} />
      <main
        className={cn(
          'min-w-0 flex-1 overflow-x-clip',
          signedIn && 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0',
        )}
      >
        {children}
      </main>
      {signedIn ? <AppMobileNav /> : null}
    </div>
  );
}
