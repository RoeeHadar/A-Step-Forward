'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { when } from '@/lib/teacher-text';
import type { RankingView, WaysView } from '@/lib/teacher-ways-view';
import { useI18n } from '@/providers/i18n-provider';

const SURE: Record<RankingView['sure'], { he: string; en: string }> = {
  none: { he: 'עוד אין ניחוש', en: 'No guess yet' },
  guess: { he: 'ניחוש ראשון', en: 'A first guess' },
  likely: { he: 'כנראה', en: 'Likely' },
  known: { he: 'ברור מהתשובות', en: 'Clear from the answers' },
};
const SOURCE: Record<WaysView['latest'][number]['source'], { he: string; en: string }> = {
  said: { he: 'התלמיד אמר', en: 'The student said' },
  first_check: { he: 'השאלות הראשונות', en: 'First questions' },
  lesson: { he: 'שאלה בשיעור', en: 'A question in a lesson' },
  practice: { he: 'תרגול', en: 'Practice' },
  test: { he: 'מבחן', en: 'Test' },
};

/** For the student's teacher only. The student is not told how the site sees them. */
export function TeacherWays({ studentId, view }: { studentId: string; view: WaysView | null }) {
  const he = useI18n().locale === 'he';
  const l = he ? 'he' : 'en';
  if (!view) {
    return (
      <Card he={he}>
        <p role="alert" className="mt-2">
          {he ? 'המידע לא נטען. כדאי לרענן את הדף.' : 'This did not load. Please refresh the page.'}
        </p>
      </Card>
    );
  }
  return (
    <Card he={he}>
      <p className="mt-1 text-muted-foreground">
        {he
          ? 'זה מתחיל בניחוש ומשתפר עם כל תשובה. התלמיד לא רואה את זה.'
          : 'This starts as a guess and improves with every answer. The student does not see it.'}
      </p>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
        <Best he={he} label={he ? 'מבין הכי טוב' : 'Understands best'} r={view.understand} />
        <Best he={he} label={he ? 'פותר הכי טוב' : 'Solves best'} r={view.solve} />
      </dl>
      {view.total > 0 ? (
        <details className="mt-4">
          <summary className="min-h-11 cursor-pointer py-2 font-bold">
            {he ? 'על מה זה מבוסס' : 'What this is based on'}
          </summary>
          <div className="grid gap-x-12 gap-y-4 sm:grid-cols-2">
            <Counts he={he} label={he ? 'הבנה' : 'Understanding'} r={view.understand} />
            <Counts he={he} label={he ? 'פתרון' : 'Solving'} r={view.solve} />
          </div>
          <h3 className="mt-4 font-bold">
            {view.total > view.latest.length
              ? he
                ? `${view.latest.length} האחרונות מתוך ${view.total}`
                : `The latest ${view.latest.length} of ${view.total}`
              : he
                ? 'הכול, מהחדש לישן'
                : 'Everything, newest first'}
          </h3>
          <ul className="mt-1">
            {view.latest.map((e, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                <span>
                  {e.way[l]}
                  {e.topic ? (
                    <>
                      {', '}
                      <bdi>{e.topic[l]}</bdi>
                    </>
                  ) : null}
                  {': '}
                  {e.source === 'said'
                    ? e.right
                      ? he
                        ? 'מתאים לו'
                        : 'it suits them'
                      : he
                        ? 'קשה לו'
                        : 'it is hard for them'
                    : e.right
                      ? he
                        ? 'תשובה נכונה'
                        : 'right answer'
                      : he
                        ? 'תשובה שגויה'
                        : 'wrong answer'}
                </span>
                <span className="text-sm text-muted-foreground">
                  {SOURCE[e.source][l]}, {when(e.at, he, false)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <Mine key={view.mine?.at} he={he} studentId={studentId} view={view} />
    </Card>
  );
}

function Card({ he, children }: { he: boolean; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 lg:col-span-2">
      <h2 className="font-semibold">
        {he ? 'איך התלמיד מבין ופותר הכי טוב' : 'How this student understands and solves best'}
      </h2>
      {children}
    </section>
  );
}

function Best({ he, label, r }: { he: boolean; label: string; r: RankingView }) {
  const l = he ? 'he' : 'en';
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>
        {r.main ? <strong className="block text-xl">{r.main[l]}</strong> : null}
        <span>{SURE[r.sure][l]}</span>
        {r.second ? (
          <span className="text-muted-foreground">
            {he ? `. אחר כך: ${r.second.he}` : `. Next: ${r.second.en}`}
          </span>
        ) : null}
      </dd>
    </div>
  );
}

function Counts({ he, label, r }: { he: boolean; label: string; r: RankingView }) {
  return (
    <div>
      <h3 className="font-bold">{label}</h3>
      {r.counts.length === 0 ? (
        <p className="text-muted-foreground">{he ? 'עוד אין תשובות.' : 'No answers yet.'}</p>
      ) : (
        <ul>
          {r.counts.map((c) => (
            <li key={c.id} className="flex justify-between gap-4 py-1">
              <span>{c.name[he ? 'he' : 'en']}</span>
              <span className="tabular-nums">
                {he ? `${c.right} נכונות מתוך ${c.answers}` : `${c.right} right of ${c.answers}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Mine({ he, studentId, view }: { he: boolean; studentId: string; view: WaysView }) {
  const l = he ? 'he' : 'en';
  const router = useRouter();
  const { mine } = view;
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState(mine?.id ?? '');
  const [reason, setReason] = useState(mine?.reason ?? '');
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const send = async (method: 'PUT' | 'DELETE') => {
    setState('busy');
    const res = await fetch(`/api/educator/students/${encodeURIComponent(studentId)}/way`, {
      method,
      ...(method === 'PUT'
        ? {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ way, reason }),
          }
        : {}),
    }).catch(() => null);
    if (!res?.ok) return setState('failed');
    setState('idle');
    setOpen(false);
    router.refresh();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send('PUT');
  };
  return (
    <div className="mt-4 border-t border-border pt-4">
      {mine ? (
        <>
          <p>
            <strong>
              {he ? `ההצעה שלך: ${mine.name.he}` : `Your suggestion: ${mine.name.en}`}
            </strong>
            <span className="text-muted-foreground"> {when(mine.at, he, false)}</span>
          </p>
          <p dir="auto" className="whitespace-pre-wrap break-words">
            {mine.reason}
          </p>
          <p className="mt-1 text-muted-foreground">
            {mine.agrees === null
              ? he
                ? 'התשובות עוד לא מראות בבירור אם זה מתאים. בינתיים האתר מסביר קודם בדרך שהצעת.'
                : 'The answers do not show clearly yet whether this fits. Meanwhile the site explains this way first.'
              : mine.agrees
                ? he
                  ? 'גם התשובות מראות את זה.'
                  : 'The answers show the same.'
                : he
                  ? `התשובות מראות משהו אחר: ${view.understand.main?.he}. האתר עדיין מסביר קודם בדרך שהצעת.`
                  : `The answers show something else: ${view.understand.main?.en}. The site still explains your way first.`}
          </p>
        </>
      ) : null}
      {open ? (
        <form onSubmit={submit} className="mt-2 space-y-3">
          <label className="block font-bold">
            {he ? 'איזו דרך מתאימה יותר' : 'Which way fits better'}
            <select
              required
              value={way}
              onChange={(e) => setWay(e.target.value)}
              className="mt-1 block min-h-11 w-full max-w-xs rounded-md border border-border-bright bg-card px-3 font-normal"
            >
              <option value="" disabled>
                {he ? 'לבחור דרך' : 'Choose a way'}
              </option>
              {view.choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name[l]}
                </option>
              ))}
            </select>
          </label>
          <label className="block font-bold">
            {he ? 'מה ראית שמראה את זה' : 'What did you see that shows it'}
            <textarea
              required
              dir="auto"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 block w-full rounded-md border border-border-bright bg-card px-3 py-2 font-normal"
            />
          </label>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={state === 'busy' || !way || !reason.trim()}
              className="min-h-11 rounded-md bg-primary px-5 font-bold text-primary-foreground disabled:opacity-60"
            >
              {he ? 'לשמור את ההצעה' : 'Save the suggestion'}
            </button>
            <button type="button" className="text-link min-h-11" onClick={() => setOpen(false)}>
              {he ? 'לא עכשיו' : 'Not now'}
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-1 flex flex-wrap gap-x-6">
          <button type="button" className="text-link min-h-11" onClick={() => setOpen(true)}>
            {mine
              ? he
                ? 'לשנות את ההצעה'
                : 'Change the suggestion'
              : he
                ? 'להציע דרך אחרת'
                : 'Suggest another way'}
          </button>
          {mine ? (
            <button
              type="button"
              disabled={state === 'busy'}
              className="text-link min-h-11 disabled:opacity-60"
              onClick={() => void send('DELETE')}
            >
              {he ? 'לחזור למה שהתשובות מראות' : 'Go back to what the answers show'}
            </button>
          ) : null}
        </div>
      )}
      {state === 'failed' ? (
        <p role="alert" className="font-semibold text-destructive">
          {he ? 'זה לא נשמר. אפשר לנסות שוב.' : 'That was not saved. Please try again.'}
        </p>
      ) : null}
    </div>
  );
}
