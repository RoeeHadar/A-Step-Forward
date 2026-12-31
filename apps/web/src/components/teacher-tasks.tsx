'use client';

import Link from 'next/link';
import { isOpen } from '@/lib/teacher-task-state';
import type { TaskRow } from '@/lib/teacher-task-row';
import { kindText, progressText, when } from '@/lib/teacher-text';
import { useI18n } from '@/providers/i18n-provider';

/** The student's tasks: what is still open, then the last few that are finished. */
export function TeacherTasks({ tasks }: { tasks: TaskRow[] | null }) {
  const he = useI18n().locale === 'he';
  if (!tasks) {
    return (
      <p role="alert">
        {he
          ? 'המשימות מהמורה לא נטענו. כדאי לרענן את הדף.'
          : 'The tasks from your teacher did not load. Please refresh the page.'}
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
