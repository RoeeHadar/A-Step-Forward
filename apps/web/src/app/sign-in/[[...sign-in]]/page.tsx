import Link from 'next/link';
import { SignIn } from '@clerk/nextjs';
import { getServerLocale } from '@/i18n/locale-server';
import { Logo } from '@/components/logo';

export default async function SignInPage() {
  return (
    <div className="squared flex min-h-screen flex-col items-center justify-center gap-8 p-4">
      <Link href="/">
        <Logo locale={await getServerLocale()} />
      </Link>
      <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" forceRedirectUrl="/app" />
    </div>
  );
}
