'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useI18n } from '@/providers/i18n-provider';

const STR = {
  he: 'סיימת נושא. כל הכבוד!',
  en: 'Topic finished. Well done!',
} as const;

export function MicroWinToast() {
  const searchParams = useSearchParams();
  const { locale } = useI18n();
  const isHe = locale === 'he';
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const completed =
      searchParams.get('completed') === '1' || searchParams.get('lesson_done') === 'true';
    if (!completed) return;

    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), 4000);
    return () => window.clearTimeout(timer);
  }, [searchParams]);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-4 bottom-24 z-50 mx-auto w-fit rounded-md bg-foreground px-5 py-3 font-medium text-background md:bottom-6"
      dir={isHe ? 'rtl' : 'ltr'}
    >
      {STR[isHe ? 'he' : 'en']}
    </div>
  );
}