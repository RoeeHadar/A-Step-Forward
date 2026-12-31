'use client';

import Link from 'next/link';
import { useI18n } from '@/providers/i18n-provider';

export function FirstQuestionsCard() {
  const he = useI18n().locale === 'he';
  return (
    <section className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 rounded-lg bg-surface-2 px-5 py-5 sm:px-7">
      <div>
        <h2 className="text-xl font-bold">{he ? 'כמה שאלות קצרות להתחלה' : 'A few short questions to start'}</h2>
        <p className="mt-1 text-muted-foreground">
          {he
            ? 'כמה דקות, בלי ציון. התשובות עוזרות לנו להסביר לך טוב יותר.'
            : 'A few minutes, no grade. Your answers help us explain things better to you.'}
        </p>
      </div>
      <Link
        href="/app/first-questions"
        prefetch={false}
        className="inline-flex min-h-11 items-center rounded-md bg-mark px-6 font-bold text-mark-foreground transition-[filter] hover:brightness-105"
      >
        {he ? 'להתחיל' : 'Start'}
      </Link>
    </section>
  );
}
