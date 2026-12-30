import Link from 'next/link';
import { SignIn } from '@clerk/nextjs';
import { getServerLocale } from '@/i18n/locale-server';
import { Logo } from '@/components/logo';

export default async function SignInPage() {
  return (
    <div className="band flex min-h-screen flex-col items-center justify-center gap-8 p-4">
      <Link href="/" prefetch={false}>
        <Logo locale={await getServerLocale()} />
      </Link>
      {/* Slate focus rings again: the form is a light card. */}
      <div className="[--ring:var(--primary)]">
        <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" forceRedirectUrl="/app" />
      </div>
    </div>
  );
}
