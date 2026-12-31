'use client';

import Link from 'next/link';
import { isOpen } from '@/lib/teacher-task-state';
import type { TaskRow } from '@/lib/teacher-task-row';
import type { StudentTest } from '@/lib/teacher-tests';
import { kindText, progressText, when } from '@/lib/teacher-text';
import { useI18n } from '@/providers/i18n-provider';

const TEST_STATE: Record<StudentTest['state'], { he: string; en: string }> = {
  new: { he: 'עוד לא התחלת', en: 'Not started' },
  working: { he: 'הזמן רץ', en: 'The time is running' },
  closed: { he: 'המועד עבר', en: 'The date has passed' },
  sent: { he: 'הוגש, מחכה למורה', en: 'Handed in, waits for your teacher' },
  released: { he: 'יש ציון והערות', en: 'Result and notes are in' },
};

/** Tests that can still be taken, then two others. A running one comes first. */
function testRows(tests: StudentTest[]): StudentTest[] {
  const now = tests.filter((t) => t.state === 'working');
  const next = tests
    .filter((t) => t.state === 'new')
    .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'));
  const rest = tests.filter((t) => !now.includes(t) && !next.includes(t));
  return [...now, ...next, ...rest.slice(0, 2)];
}

/** From the teacher: tests, then tasks still open, then the last few that are finished. */
export function TeacherTasks({
  tasks,
  tests,
}: {
  tasks: TaskRow[] | null;
  tests: StudentTest[] | null;
}) {
  const he = useI18n().locale === 'he';
  if (!tasks || !tests) {
    return (
      <p role="alert">
        {he
          ? 'מה שהמורה נתן לא נטען. כדאי לרענן את הדף.'
          : 'What your teacher gave you did not load. Please refresh the page.'}
      </p>
    );
  }
  const open = tasks
    .filter((t) => isOpen(t.progress))
    .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'));
  const rows = [...open, ...tasks.filter((t) => !isOpen(t.progress)).slice(0, 3)];
  return (
    <section>
      <h2 className="mb-3 text-2xl font-bold">{he ? 'מהמורה שלך' : 'From your teacher'}</h2>
      <ul className="rows">
        {testRows(tests).map((t) => (
          <li key={t.id}>
            <Link
              href={`/app/teacher-tests/${t.id}`}
              prefetch={false}
              className="group flex flex-wrap items-baseline justify-between gap-x-4 border-t border-border py-4"
            >
              <strong
                dir="auto"
                className="min-w-0 break-words text-start text-lg group-hover:underline group-hover:underline-offset-4"
              >
                {t.title}
              </strong>
              <span className="text-muted-foreground">
                {he ? `מבחן, ${t.minutes} דקות` : `Test, ${t.minutes} minutes`}.{' '}
                {TEST_STATE[t.state][he ? 'he' : 'en']}
                {t.state === 'new' && t.dueAt
                  ? `. ${he ? 'עד' : 'Until'} ${when(t.dueAt, he)}`
                  : ''}
              </span>
            </Link>
          </li>
        ))}
        {rows.map((t) => (
          <li key={t.id}>
            <Link
              href={`/app/tasks/${t.id}`}
              prefetch={false}
              className="group flex flex-wrap items-baseline justify-between gap-x-4 border-t border-border py-4"
            >
              <strong
                dir="auto"
                className="min-w-0 break-words text-start text-lg group-hover:underline group-hover:underline-offset-4"
              >
                {t.name[he ? 'he' : 'en']}
              </strong>
              <span className="text-muted-foreground">
                {kindText(t.kind, t.items, he)}. {progressText(t.kind, t.items, t.progress, he)}
                {isOpen(t.progress) && t.dueAt ? `. ${he ? 'עד' : 'Due'} ${when(t.dueAt, he)}` : ''}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
