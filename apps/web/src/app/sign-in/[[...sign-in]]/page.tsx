import { SignIn } from '@clerk/nextjs';
import type { Metadata } from 'next';
import { getServerLocale } from '@/i18n/locale-server';
import { getMessages } from '@/i18n/messages';
import { pageSeo } from '@/lib/seo-page';
import { seoCopy } from '@/lib/seo-copy';

// AS-199: own title (existing nav label) and description, canonical + hreflang on /sign-in.
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getServerLocale();
  return pageSeo({ path: '/sign-in', locale, title: getMessages(locale).nav.signIn, description: seoCopy('signInDescription', locale) });
}

export default function SignInPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" forceRedirectUrl="/app" />
    </div>
  );
}
