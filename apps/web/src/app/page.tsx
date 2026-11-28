import { SiteHeader } from '@/components/site-header';
import { LandingHero } from '@/components/landing-hero';
import type { Metadata } from 'next';
import { getServerLocale } from '@/i18n/locale-server';
import { getMessages } from '@/i18n/messages';
import { SITE_NAME } from '@/lib/site-metadata';
import { pageSeo } from '@/lib/seo-page';
import { SeoLinks } from '@/components/seo-links';

// AS-199: per-locale title/description (existing landing strings), canonical + hreflang he/en/x-default.
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getServerLocale();
  const t = getMessages(locale).landing;
  return pageSeo({ path: '/', locale, title: `${SITE_NAME} – ${t.heroLine1} ${t.heroLine2}`, description: t.subtitle, absoluteTitle: true, linksInPage: true });
}

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const locale = await getServerLocale();
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SeoLinks path="/" locale={locale} />
      <SiteHeader />
      <main className="flex-1">
        <LandingHero />
      </main>
    </div>
  );
}
