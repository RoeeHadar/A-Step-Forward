'use client';

import Link from 'next/link';
import type { TestSummary } from '@/lib/teacher-tests';
import { when } from '@/lib/teacher-text';
import { useI18n } from '@/providers/i18n-provider';

export function TeacherTestList({ tests }: { tests: TestSummary[] }) {
  const he = useI18n().locale === 'he';
  return (
    <div className="mx-auto max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-4xl font-bold">{he ? 'מבחנים' : 'Tests'}</h1>
        <Link
          href="/educator/tests/new"
          className="inline-flex min-h-12 items-center rounded-md bg-primary px-6 font-bold text-primary-foreground"
        >
          {he ? 'מבחן חדש' : 'New test'}
        </Link>
      </div>
      {tests.length === 0 ? (
        <p className="mt-6 text-lg text-muted-foreground">
          {he
            ? 'עוד אין מבחנים. האתר מכין טיוטה מנושאים או מחומר שלך, ושום דבר לא נשלח לפני אישור.'
            : 'No tests yet. The site drafts one from topics or your own material, and nothing is sent before you approve it.'}
        </p>
      ) : (
        <ul className="rows mt-6">
          {tests.map((t) => (
            <li key={t.id}>
              <Link
                href={`/educator/tests/${t.id}`}
                className="group flex flex-wrap items-baseline justify-between gap-x-6 border-t border-border py-4"
              >
                <span className="min-w-0">
                  <strong
                    dir="auto"
                    className="block break-words text-start text-lg group-hover:underline"
                  >
                    {t.title}
                  </strong>
                  <span className="text-muted-foreground">
                    {he ? `${t.minutes} דקות` : `${t.minutes} minutes`}
                    {t.dueAt ? `, ${he ? 'עד' : 'until'} ${when(t.dueAt, he)}` : ''}
                  </span>
                </span>
                <span>
                  {t.students.length === 0 ? (
                    he ? (
                      'להדפסה'
                    ) : (
                      'To print'
                    )
                  ) : !t.sentAt ? (
                    he ? (
                      'טיוטה, לא נשלח'
                    ) : (
                      'Draft, not sent'
                    )
                  ) : (
                    <>
                      {he
                        ? `${t.submitted} מתוך ${t.students.length} הגישו`
                        : `${t.submitted} of ${t.students.length} handed in`}
                      {t.toCheck.length > 0 ? (
                        <strong>
                          {he ? `, ${t.toCheck.length} לבדיקה` : `, ${t.toCheck.length} to check`}
                        </strong>
                      ) : null}
                    </>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
