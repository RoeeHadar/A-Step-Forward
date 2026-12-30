'use client';

import { Skeleton } from '@asf/ui/skeleton';
import { useLanguagePreference } from '@/hooks/use-language-preference';

const STR = {
  he: {
    title: 'מכינים את המבחן שלך…',
    blurb: 'בדרך כלל זה לוקח כמה שניות. אם צריך לכתוב שאלות חדשות, זה יכול לקחת עד שתי דקות.',
  },
  en: {
    title: 'Preparing your test…',
    blurb: 'This usually takes a few seconds. If new questions have to be written, it can take up to two minutes.',
  },
} as const;

/** Without this file, a click on the weekly test shows nothing until the test is ready. */
export default function WeeklyTestLoading() {
  const [lang] = useLanguagePreference('he');
  const t = STR[lang];
  return (
    <div
      className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8"
      dir={lang === 'he' ? 'rtl' : 'ltr'}
    >
      <div role="status">
        <h1 className="font-display text-2xl font-bold">{t.title}</h1>
        <p className="mt-2 text-muted-foreground">{t.blurb}</p>
      </div>
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}
