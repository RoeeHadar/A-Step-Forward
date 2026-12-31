'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { TaskRow } from '@/lib/teacher-task-row';
import { isOpen, type TaskProgress } from '@/lib/teacher-task-state';
import { kindText, progressText, when } from '@/lib/teacher-text';
import { useI18n } from '@/providers/i18n-provider';

interface StudentRow {
  id: string;
  name: string;
  progress: TaskProgress;
  answer: string | null;
  reply: string | null;
}

export function TeacherTaskView({ task, students }: { task: TaskRow; students: StudentRow[] }) {
  const he = useI18n().locale === 'he';
  const router = useRouter();
  const [removing, setRemoving] = useState<'no' | 'confirm' | 'busy' | 'failed'>('no');
  const finished = students.filter((s) => !isOpen(s.progress)).length;

  const remove = async () => {
    if (removing !== 'confirm') return setRemoving('confirm');
    setRemoving('busy');
    const res = await fetch(`/api/educator/tasks/${task.id}`, {
      method: 'DELETE',
    }).catch(() => null);
    if (!res?.ok) return setRemoving('failed');
    router.push('/educator/tasks');
    router.refresh();
  };

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/educator/tasks" className="text-link">
        {he ? 'כל המשימות' : 'All tasks'}
      </Link>
      <h1 className="mt-4 break-words text-4xl font-bold leading-tight" dir="auto">
        {task.name[he ? 'he' : 'en']}
      </h1>
      <p className="mt-2 text-lg text-muted-foreground">
        {kindText(task.kind, task.items, he)}
        {task.dueAt ? `, ${he ? 'עד' : 'due'} ${when(task.dueAt, he)}` : ''}.{' '}
        {he
          ? `${finished} מתוך ${students.length} סיימו.`
          : `${finished} of ${students.length} finished.`}
      </p>
      {task.note ? (
        <p dir="auto" className="mt-4 whitespace-pre-wrap break-words">
          {task.note}
        </p>
      ) : null}
      <ul className="rows mt-6">
        {students.map((s) => (
          <li key={s.id} className="border-t border-border py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6">
              <Link href={`/educator/students/${s.id}`} className="text-link text-lg">
                <bdi>{s.name}</bdi>
              </Link>
              <span className={s.progress.late ? 'font-semibold text-destructive' : undefined}>
                {progressText(task.kind, task.items, s.progress, he)}
              </span>
            </div>
            {s.answer ? (
              <div className="mt-3">
                <p
                  dir="auto"
                  className="whitespace-pre-wrap break-words rounded-md bg-background p-4"
                >
                  {s.answer}
                </p>
                <Reply key={s.reply ?? ''} taskId={task.id} student={s} he={he} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="mt-8">
        <button
          type="button"
          disabled={removing === 'busy'}
          onClick={() => void remove()}
          className="min-h-11 font-bold text-destructive underline underline-offset-4"
        >
          {removing === 'confirm' || removing === 'busy'
            ? he
              ? 'כן, לבטל את המשימה לכולם'
              : 'Yes, take the task back from everyone'
            : he
              ? 'לבטל את המשימה'
              : 'Take the task back'}
        </button>
        {removing === 'failed' ? (
          <p role="alert" className="font-semibold text-destructive">
            {he ? 'הביטול לא הצליח. אפשר לנסות שוב.' : 'That did not work. Please try again.'}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Reply({ taskId, student, he }: { taskId: string; student: StudentRow; he: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(student.reply ?? '');
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'changed'>('idle');
  const id = `reply-${student.id}`;
  const send = async () => {
    setState('busy');
    const res = await fetch(`/api/educator/tasks/${taskId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ student_id: student.id, text, answer: student.answer }),
    }).catch(() => null);
    setState(res?.ok ? 'idle' : res?.status === 404 ? 'changed' : 'failed');
    if (res?.ok || res?.status === 404) router.refresh();
  };
  return (
    <form
      className="mt-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label htmlFor={id} className="font-bold">
        {he ? 'התגובה שלך' : 'Your reply'}
      </label>
      <textarea
        id={id}
        dir="auto"
        rows={2}
        maxLength={4000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="mt-1 block w-full rounded-md border border-border-bright bg-card px-3 py-2"
      />
      <button
        type="submit"
        disabled={state === 'busy' || !text.trim() || text === student.reply}
        className="mt-2 min-h-11 rounded-md bg-primary px-5 font-bold text-primary-foreground disabled:opacity-60"
      >
        {student.reply ? (he ? 'לעדכן' : 'Update') : he ? 'לשלוח תגובה' : 'Send reply'}
      </button>
      {state === 'changed' ? (
        <p role="alert" className="mt-2 font-semibold text-destructive">
          {he
            ? 'התגובה לא נשלחה, כי התשובה השתנתה בינתיים. התשובה החדשה מופיעה למעלה.'
            : 'This was not sent, because the answer changed. The new answer is shown above.'}
        </p>
      ) : null}
      {state === 'failed' ? (
        <p role="alert" className="mt-2 font-semibold text-destructive">
          {he ? 'השליחה לא הצליחה. אפשר לנסות שוב.' : 'That was not sent. Please try again.'}
        </p>
      ) : null}
    </form>
  );
}
