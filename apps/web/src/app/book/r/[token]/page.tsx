import type { Metadata } from 'next';
import { BookStatusClient } from '@/components/book-status-client';
import { getServerLocale } from '@/i18n/locale-server';
import { pageSeo } from '@/lib/seo-page';
import { seoCopy } from '@/lib/seo-copy';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ token: string }> };

// AS-199: a private booking link: own title/description, and kept out of search results (noindex).
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const locale = await getServerLocale();
  return pageSeo({
    path: `/book/r/${encodeURIComponent(token)}`,
    locale,
    title: seoCopy('bookStatusTitle', locale),
    description: seoCopy('bookStatusDescription', locale),
    robots: { index: false, follow: false },
  });
}

export default async function BookStatusPage({ params }: Props) {
  const { token } = await params;
  return <BookStatusClient token={token} />;
}
