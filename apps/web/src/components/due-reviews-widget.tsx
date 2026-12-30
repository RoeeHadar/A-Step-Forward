'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Skeleton } from '@asf/ui/skeleton';
import { useI18n } from '@/providers/i18n-provider';

interface DueReviewItem {
  atom_id: string;
  concept_id: string;
  concept_name: string;
  concept_name_he: string | null;
  last_score: number;
  times_practiced: number;
}

const STR = {
  he: {
    more: (n: number) => `ועוד ${n}`,
    cta: '15 דקות עם המאמן',
    practiceCta: 'להתחיל חזרה',
  },
  en: {
    more: (n: number) => `and ${n} more`,
    cta: '15 minutes with the coach',
    practiceCta: 'Start reviewing',
  },
} as const;

const MAX_INLINE = 3;

/** Hidden when nothing is due. */
export function DueReviewsWidget({ sectionTitle }: { sectionTitle: string }) {
  const { locale } = useI18n();
  const isHe = locale === 'he';
  const t = STR[isHe ? 'he' : 'en'];

  const [items, setItems] = useState<DueReviewItem[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/coach/due-reviews')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.items)) {
          setItems(data.items as DueReviewItem[]);
        } else if (!cancelled) {
          setItems([]);
        }
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (items === null) {
    return (
      <div aria-hidden>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="mt-3 h-5 w-40" />
      </div>
    );
  }

  if (items.length === 0) return null;

  const names = items
    .slice(0, MAX_INLINE)
    .map((item) => (isHe && item.concept_name_he ? item.concept_name_he : item.concept_name));
  const overflowCount = items.length - names.length;

  return (
    <section dir={isHe ? 'rtl' : 'ltr'}>
      <h2 className="mb-1.5 text-xl font-bold">{sectionTitle}</h2>
      <p>
        {names.join(', ')}
        {overflowCount > 0 ? ` ${t.more(overflowCount)}` : ''}
      </p>
      <p className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
        <Link href="/app/practice?mode=due" className="text-link">
          {t.practiceCta}
        </Link>
        <Link href="/app/chat/coach?mode=quick&duration=15" className="text-link">
          {t.cta}
        </Link>
      </p>
    </section>
  );
}
