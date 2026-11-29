import { SiteHeader } from '@/components/site-header';
import { AmbientBackground } from '@/components/ambient-background';
import { BookLessonClient } from '@/components/book-lesson-client';
import { getAuthContext } from '@/lib/auth';
import type { Metadata } from 'next';
import { getServerLocale } from '@/i18n/locale-server';
import { getMessages } from '@/i18n/messages';
import { pageSeo } from '@/lib/seo-page';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getServerLocale();
  const t = getMessages(locale).book;
  return pageSeo({ path: '/book', locale, title: t.title, description: t.subtitle });
}

export const dynamic = 'force-dynamic';

export default async function BookPage() {
  const auth = await getAuthContext();
  const isAdmin = auth?.role === 'admin';

  return (
    <div className="relative min-h-screen">
      <AmbientBackground />
      <SiteHeader />
      <main>
        <BookLessonClient isAdmin={isAdmin} />
      </main>
    </div>
  );
}
