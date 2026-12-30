import Link from 'next/link';
import { SignUp } from '@clerk/nextjs';
import { getServerLocale } from '@/i18n/locale-server';
import { Logo } from '@/components/logo';

export default async function SignUpPage() {
  return (
    <div className="squared flex min-h-screen flex-col items-center justify-center gap-8 p-4">
      <Link href="/">
        <Logo locale={await getServerLocale()} />
      </Link>
      <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" forceRedirectUrl="/identity" />
    </div>
  );
}
