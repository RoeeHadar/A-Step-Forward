import { SignUp } from '@clerk/nextjs';
import type { Metadata } from 'next';
import { getServerLocale } from '@/i18n/locale-server';
import { getMessages } from '@/i18n/messages';
import { pageSeo } from '@/lib/seo-page';
import { seoCopy } from '@/lib/seo-copy';

// AS-199: own title (existing nav label) and description, canonical + hreflang on /sign-up.
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getServerLocale();
  return pageSeo({ path: '/sign-up', locale, title: getMessages(locale).nav.signUp, description: seoCopy('signUpDescription', locale) });
}

export default function SignUpPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" forceRedirectUrl="/identity" />
    </div>
  );
}
