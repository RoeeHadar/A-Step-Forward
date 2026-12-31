'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { TaskRow } from '@/lib/teacher-task-row';
import { kindText, progressText, when } from '@/lib/teacher-text';
import { useI18n } from '@/providers/i18n-provider';

export function StudentTaskView({
  task,
  href,
  answer,
  reply,
}: {
  task: TaskRow;
  /** Where a lesson or practice is done. Null for a task in the teacher's words. */
  href: string | null;
  answer: string | null;
  reply: string | null;
}) {
  const he = useI18n().locale === 'he';
  const { state } = task.progress;
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/app" className="text-link">
        {he ? 'חזרה לשבוע שלי' : 'Back to my week'}
      </Link>
      <h1 className="mt-4 break-words text-4xl font-bold leading-tight" dir="auto">
        {task.name[he ? 'he' : 'en']}
      </h1>
      <p className="mt-2 text-lg text-muted-foreground">
        {kindText(task.kind, task.items, he)}.{' '}
        {progressText(task.kind, task.items, task.progress, he)}
        {task.dueAt ? `. ${he ? 'עד' : 'Due'} ${when(task.dueAt, he)}` : ''}
      </p>
      {task.note ? (
        <p dir="auto" className="mt-5 whitespace-pre-wrap break-words text-lg">
          {task.note}
        </p>
      ) : null}
      {href ? (
        <Link
          href={href}
          className="mt-6 inline-flex min-h-12 items-center rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground"
        >
          {task.kind === 'lesson'
            ? he
              ? 'לשיעור'
              : 'Open the lesson'
            : state === 'new'
              ? he
                ? 'להתחיל לתרגל'
                : 'Start practising'
              : state === 'started'
                ? he
                  ? 'להמשיך לתרגל'
                  : 'Continue practising'
                : he
                  ? 'לתרגל עוד'
                  : 'Practise more'}
        </Link>
      ) : (
        <OwnAnswer id={task.id} he={he} answer={answer} locked={state === 'answered'} />
      )}
      {task.kind === 'lesson' && state === 'new' ? (
        <p className="mt-3 text-muted-foreground">
          {he
            ? 'המשימה תושלם כשהשיעור יסומן בסופו כנקרא.'
            : 'The task is done when you mark the lesson as read at its end.'}
        </p>
      ) : null}
      {reply ? (
        <section className="mt-8 rounded-lg bg-surface-2 p-5">
          <h2 className="text-xl font-bold">{he ? 'תשובת המורה' : 'Your teacher’s reply'}</h2>
          <p dir="auto" className="mt-2 whitespace-pre-wrap break-words">
            {reply}
          </p>
        </section>
      ) : null}
    </div>
  );
}

function OwnAnswer({
  id,
  he,
  answer,
  locked,
}: {
  id: string;
  he: boolean;
  answer: string | null;
  locked: boolean;
}) {
  const router = useRouter();
  const [text, setText] = useState(answer ?? '');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed' | 'changed'>('idle');
  if (locked) {
    return (
      <section className="mt-6">
        <h2 className="text-xl font-bold">{he ? 'התשובה שלך' : 'Your answer'}</h2>
        <p dir="auto" className="mt-2 whitespace-pre-wrap break-words">
          {answer}
        </p>
      </section>
    );
  }
  const send = async () => {
    setState('sending');
    const status = await fetch(`/api/learner/tasks/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }).then(
      (r) => r.status,
      () => 0,
    );
    setState(status === 200 ? 'sent' : status === 404 ? 'changed' : 'failed');
    if (status === 200) router.refresh();
  };
  return (
    <form
      className="mt-6"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label htmlFor="answer" className="text-xl font-bold">
        {he ? 'התשובה שלך' : 'Your answer'}
      </label>
      <textarea
        id="answer"
        dir="auto"
        rows={8}
        maxLength={8000}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setState('idle');
        }}
        className="mt-2 w-full rounded-md border border-border-bright bg-card px-4 py-3"
      />
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={state === 'sending' || !text.trim() || text === answer}
          className="min-h-12 rounded-md bg-primary px-6 font-bold text-primary-foreground disabled:opacity-60"
        >
          {answer ? (he ? 'לשלוח תיקון' : 'Send the change') : he ? 'לשלוח למורה' : 'Send'}
        </button>
        <p
          role="status"
          className={
            state === 'failed' || state === 'changed' ? 'font-semibold text-destructive' : ''
          }
        >
          {state === 'sent'
            ? he
              ? 'נשלח למורה.'
              : 'Sent to your teacher.'
            : state === 'failed'
              ? he
                ? 'השליחה לא הצליחה, והתשובה עדיין כאן. אפשר לנסות שוב.'
                : 'That was not sent. Your answer is still here, please try again.'
              : state === 'changed'
                ? he
                  ? 'התשובה לא נשלחה, כי כבר יש תגובה מהמורה או שהמשימה בוטלה. כדאי להעתיק אותה ולרענן את הדף.'
                  : 'This was not sent: the teacher has already replied or took the task back. Copy your text and refresh the page.'
                : ''}
        </p>
      </div>
    </form>
  );
}
