'use client';

import Link from 'next/link';
import { TASK_LIMIT, type TaskKind } from '@/lib/teacher-task-state';
import { kindText, when } from '@/lib/teacher-text';
import { useI18n } from '@/providers/i18n-provider';

export interface GivenTask {
  id: string;
  kind: TaskKind;
  items: number | null;
  name: { en: string; he: string };
  dueAt: string | null;
  students: number;
  finished: number;
  toRead: number;
}

export function TeacherTaskList({ tasks }: { tasks: GivenTask[] }) {
  const he = useI18n().locale === 'he';
  return (
    <div className="mx-auto max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-4xl font-bold">{he ? 'משימות' : 'Tasks'}</h1>
        <Link
          href="/educator/tasks/new"
          className="inline-flex min-h-12 items-center rounded-md bg-primary px-6 font-bold text-primary-foreground"
        >
          {he ? 'משימה חדשה' : 'New task'}
        </Link>
      </div>
      {tasks.length === 0 ? (
        <p className="mt-6 text-lg text-muted-foreground">
          {he
            ? 'עוד לא נתת משימות. אפשר לתת שיעור, תרגול או משימה במילים שלך.'
            : 'No tasks yet. You can give a lesson, practice, or a task in your own words.'}
        </p>
      ) : (
        <ul className="rows mt-6">
          {tasks.map((t) => (
            <li key={t.id}>
              <Link
                href={`/educator/tasks/${t.id}`}
                className="group flex flex-wrap items-baseline justify-between gap-x-6 border-t border-border py-4"
              >
                <span className="min-w-0">
                  <strong
                    dir="auto"
                    className="block break-words text-start text-lg group-hover:underline"
                  >
                    {t.name[he ? 'he' : 'en']}
                  </strong>
                  <span className="text-muted-foreground">
                    {kindText(t.kind, t.items, he)}
                    {t.dueAt ? `, ${he ? 'עד' : 'due'} ${when(t.dueAt, he)}` : ''}
                  </span>
                </span>
                <span>
                  {he
                    ? `${t.finished} מתוך ${t.students} סיימו`
                    : `${t.finished} of ${t.students} finished`}
                  {t.toRead > 0 ? (
                    <strong>{he ? `, ${t.toRead} לבדיקה` : `, ${t.toRead} to check`}</strong>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {tasks.length === TASK_LIMIT ? (
        <p className="mt-4 text-muted-foreground">
          {he ? `מוצגות ${TASK_LIMIT} המשימות האחרונות.` : `Showing the last ${TASK_LIMIT} tasks.`}
        </p>
      ) : null}
    </div>
  );
}
