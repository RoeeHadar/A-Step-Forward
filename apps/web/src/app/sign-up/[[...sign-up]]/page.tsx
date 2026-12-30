import Link from 'next/link';
import { SignUp } from '@clerk/nextjs';
import { getServerLocale } from '@/i18n/locale-server';
import { Logo } from '@/components/logo';

export default async function SignUpPage() {
  return (
    <div className="band flex min-h-screen flex-col items-center justify-center gap-8 p-4">
      <Link href="/" prefetch={false}>
        <Logo locale={await getServerLocale()} />
      </Link>
      {/* Slate focus rings again: the form is a light card. */}
      <div className="[--ring:var(--primary)]">
        <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" forceRedirectUrl="/identity" />
      </div>
    </div>
  );
}
