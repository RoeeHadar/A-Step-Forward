import type { Metadata } from 'next';
import { LegalPage, legalTitle } from '@/components/legal-page';
import { getServerLocale } from '@/i18n/locale-server';
import { pageSeo } from '@/lib/seo-page';
import { seoCopy } from '@/lib/seo-copy';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getServerLocale();
  return pageSeo({ path: '/accessibility', locale, title: legalTitle('accessibility', locale), description: seoCopy('accessibilityDescription', locale) });
}

export default function Page() {
  return <LegalPage id="accessibility" />;
}
