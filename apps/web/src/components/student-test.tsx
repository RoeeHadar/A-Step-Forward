'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { TestOptions, TestQuestionText } from '@/components/test-question';
import { ANSWER_CHARS, type OpenQuestion, type TestAnswers } from '@/lib/teacher-test';
import type { StudentTest } from '@/lib/teacher-tests';
import { when } from '@/lib/teacher-text';
import { useI18n } from '@/providers/i18n-provider';

const SAVE_AFTER_MS = 2500;

export function StudentTestView({
  test,
  open,
  now,
}: {
  test: StudentTest;
  open: { questions: OpenQuestion[]; answers: TestAnswers } | null;
  /** The server's clock: the student's may be wrong. */
  now: number;
}) {
  const he = useI18n().locale === 'he';
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const start = async () => {
    setState('busy');
    const res = await fetch(`/api/learner/tests/${test.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start' }),
    }).catch(() => null);
    setState(res?.ok || res?.status === 409 ? 'idle' : 'failed');
    router.refresh();
  };
  return (
    <div className="mx-auto max-w-3xl">
      {open ? null : (
        <Link href="/app" className="text-link">
          {he ? 'חזרה לשבוע שלי' : 'Back to my week'}
        </Link>
      )}
      <h1 className="mt-4 break-words text-4xl font-bold leading-tight" dir="auto">
        {test.title}
      </h1>
      {test.note ? (
        <p dir="auto" className="mt-4 whitespace-pre-wrap break-words text-lg">
          {test.note}
        </p>
      ) : null}
      {open && test.endsAt ? (
        <Solve key={test.id} test={test} open={open} endsAt={test.endsAt} now={now} he={he} />
      ) : test.state === 'new' ? (
        <div className="mt-5 text-lg">
          <p>
            {he
              ? `${test.questions === 1 ? 'שאלה אחת' : `${test.questions} שאלות`}, ${test.minutes} דקות.`
              : `${test.questions} ${test.questions === 1 ? 'question' : 'questions'}, ${test.minutes} minutes.`}
            {test.dueAt
              ? he
                ? ` אפשר להתחיל עד ${when(test.dueAt, he)}.`
                : ` It can be started until ${when(test.dueAt, he)}.`
              : ''}
          </p>
          <p className="mt-2">
            {he
              ? 'הזמן מתחיל לרוץ כשלוחצים ״להתחיל״, וממשיך גם אם סוגרים את הדף. התשובות נשמרות תוך כדי כתיבה.'
              : 'The time starts when you press Start and keeps running if you close the page. Your answers are saved as you write.'}
          </p>
          <button
            type="button"
            disabled={state === 'busy'}
            onClick={() => void start()}
            className="mt-6 min-h-12 rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground disabled:opacity-60"
          >
            {he ? 'להתחיל' : 'Start'}
          </button>
          {state === 'failed' ? (
            <p role="alert" className="mt-3 font-semibold text-destructive">
              {he
                ? 'המבחן לא נפתח, והזמן לא התחיל. אפשר לנסות שוב.'
                : 'The test did not open. Please try again.'}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-5 text-lg" role="status">
          {test.state === 'closed'
            ? he
              ? `אפשר היה להתחיל את המבחן עד ${when(test.dueAt!, he)}. אם פספסת, אפשר לבקש מהמורה מועד חדש.`
              : `This test could be started until ${when(test.dueAt!, he)}. If you missed it, ask your teacher for a new date.`
            : test.state === 'released'
              ? he
                ? 'המבחן נבדק. '
                : 'Your test was checked. '
              : he
                ? 'המבחן הוגש. הציון, ההערות והפתרונות יופיעו כאן אחרי שהמורה ישחרר אותם.'
                : 'Your test was handed in. The result, notes and solutions show up here once your teacher releases them.'}
          {test.attemptId ? (
            <Link href={`/app/tests/${test.attemptId}`} className="text-link">
              {he ? 'לציון ולהערות' : 'See the result and notes'}
            </Link>
          ) : null}
        </p>
      )}
    </div>
  );
}

function Solve({
  test,
  open,
  endsAt,
  now,
  he,
}: {
  test: StudentTest;
  open: { questions: OpenQuestion[]; answers: TestAnswers };
  endsAt: string;
  now: number;
  he: boolean;
}) {
  const router = useRouter();
  const [answers, setAnswers] = useState(open.answers);
  const [saved, setSaved] = useState<'yes' | 'waiting' | 'failed'>('yes');
  const [phase, setPhase] = useState<'open' | 'confirm' | 'sending' | 'failed'>('open');
  const content = JSON.stringify(answers);
  const latest = useRef(content);
  const stored = useRef(content);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const done = useRef(false);
  latest.current = content;

  // One after the other, so an older answer never lands on a newer one.
  const send = useCallback(
    (action: 'save' | 'submit') => {
      queue.current = queue.current.then(async () => {
        const body = latest.current;
        if (done.current || (action === 'save' && body === stored.current)) return true;
        const res = await fetch(`/api/learner/tests/${test.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: `{"action":"${action}","answers":${body}}`,
          keepalive: body.length < 15_000,
        }).catch(() => null);
        // Closed: handed in from another tab, taken back, or out of time.
        if (res?.status === 409 || (res?.ok && action === 'submit')) {
          done.current = true;
          router.refresh();
          return true;
        }
        if (res?.ok) stored.current = body;
        setSaved(!res?.ok ? 'failed' : latest.current === body ? 'yes' : 'waiting');
        return Boolean(res?.ok);
      });
      return queue.current;
    },
    [router, test.id],
  );
  useEffect(() => {
    if (content === stored.current) return;
    setSaved('waiting');
    const timer = setTimeout(() => void send('save'), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [content, send]);
  useEffect(() => {
    const leave = () => document.visibilityState === 'hidden' && void send('save');
    document.addEventListener('visibilitychange', leave);
    return () => document.removeEventListener('visibilitychange', leave);
  }, [send]);

  const handIn = useCallback(async () => {
    setPhase('sending');
    if (!(await send('submit'))) setPhase('failed');
  }, [send]);

  const [left, setLeft] = useState(() => Date.parse(endsAt) - now);
  useEffect(() => {
    const offset = now - Date.now();
    let over = false;
    const timer = setInterval(() => {
      const ms = Date.parse(endsAt) - (Date.now() + offset);
      setLeft(ms);
      if (ms <= 0 && !over) {
        over = true;
        void handIn();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [endsAt, now, handIn]);
  const seconds = Math.max(0, Math.ceil(left / 1000));
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const empty = open.questions.reduce(
    (n, q) => n + q.parts.filter((p) => !answers[q.id]?.[p.label]?.trim()).length,
    0,
  );
  const closed = seconds === 0 || phase === 'sending';

  return (
    <div className="mt-5">
      <div className="sticky top-16 z-10 flex flex-wrap items-baseline justify-between gap-x-6 border-b border-border bg-background py-3">
        <strong className={`text-xl ${seconds <= 300 ? 'text-destructive' : ''}`}>
          {he ? 'נשארו ' : 'Time left: '}
          <span dir="ltr" className="tabular-nums">
            {clock}
          </span>
        </strong>
        <span className="sr-only" role="status">
          {seconds <= 300 ? (he ? 'נשארו פחות מחמש דקות' : 'Less than five minutes left') : ''}
        </span>
        <span
          role="status"
          className={
            saved === 'failed' ? 'font-semibold text-destructive' : 'text-muted-foreground'
          }
        >
          {saved === 'yes'
            ? he
              ? 'התשובות שמורות'
              : 'Answers saved'
            : saved === 'waiting'
              ? he
                ? 'שומר…'
                : 'Saving…'
              : he
                ? 'לא נשמר. כדאי לבדוק את החיבור לאינטרנט'
                : 'Not saved. Check your internet connection'}
        </span>
      </div>
      {open.questions.some((q) => !q.options) ? (
        <p className="mt-4 text-muted-foreground">
          {he
            ? 'כותבים גם את הדרך, לא רק את התוצאה. אפשר לכתוב במקלדת: x^2, sqrt(x), 3/4.'
            : 'Write your steps, not only the result. You can type things like x^2, sqrt(x), 3/4.'}
        </p>
      ) : null}
      <ol className="mt-4 space-y-10">
        {open.questions.map((q, i) => (
          <li key={q.id}>
            <TestQuestionText
              n={i + 1}
              q={q}
              he={he}
              after={(label) => {
                const write = (text: string) => {
                  setPhase('open');
                  setAnswers((a) => ({ ...a, [q.id]: { ...a[q.id], [label]: text } }));
                };
                return q.options ? (
                  <TestOptions
                    options={q.options}
                    name={q.id}
                    he={he}
                    chosen={answers[q.id]?.[label]}
                    disabled={closed}
                    onPick={write}
                  />
                ) : (
                  <textarea
                    dir="auto"
                    rows={5}
                    disabled={closed}
                    maxLength={Math.floor(ANSWER_CHARS / q.parts.length)}
                    aria-label={
                      he
                        ? `תשובה לשאלה ${i + 1}${q.parts.length > 1 ? `, סעיף ${label}` : ''}`
                        : `Answer to question ${i + 1}${q.parts.length > 1 ? `, part ${label}` : ''}`
                    }
                    value={answers[q.id]?.[label] ?? ''}
                    onChange={(e) => write(e.target.value)}
                    className="mt-3 block w-full rounded-md border border-border-bright bg-card px-4 py-3"
                  />
                );
              }}
            />
          </li>
        ))}
      </ol>
      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2">
        <button
          type="button"
          disabled={phase === 'sending'}
          onClick={() =>
            phase === 'confirm' || seconds === 0 ? void handIn() : setPhase('confirm')
          }
          className="min-h-12 rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground disabled:opacity-60"
        >
          {phase === 'confirm'
            ? he
              ? 'כן, להגיש'
              : 'Yes, hand it in'
            : phase === 'sending'
              ? he
                ? 'מגיש…'
                : 'Handing in…'
              : he
                ? 'להגיש את המבחן'
                : 'Hand in the test'}
        </button>
        <p role="status" className={phase === 'failed' ? 'font-semibold text-destructive' : ''}>
          {phase === 'confirm'
            ? he
              ? `${empty > 0 ? `${empty === 1 ? 'חסרה תשובה אחת' : `חסרות ${empty} תשובות`}. ` : ''}אחרי ההגשה אי אפשר לשנות.`
              : `${empty > 0 ? `${empty} left empty. ` : ''}You cannot change anything after that.`
            : phase === 'failed'
              ? he
                ? 'ההגשה לא עברה. התשובות עדיין כאן, אפשר לנסות שוב.'
                : 'That did not go through. Your answers are still here, please try again.'
              : ''}
        </p>
      </div>
    </div>
  );
}
