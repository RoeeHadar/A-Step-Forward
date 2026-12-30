'use client';

/** One test that fits now, the bigger ones on the way, and past tests. */
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { AnswerDots } from '@/components/answer-dots';
import type { Bilingual } from '@/lib/practice-plan';
import type { TestAction, TestsPlan } from '@/lib/test-plan';

const button =
  'inline-flex min-h-12 items-center gap-2 rounded-md bg-mark px-6 text-lg font-bold text-mark-foreground transition-[filter] hover:brightness-105 disabled:opacity-70';

export function TestsHome({
  plan,
  he,
  busy,
  error,
  onStart,
}: {
  plan: TestsPlan;
  he: boolean;
  busy: boolean;
  error: string | null;
  onStart: (topics: string[], minutes: number) => void;
}) {
  const say = (b: Bilingual) => (he ? b.he : b.en);
  const { main, steps, past } = plan;

  const go = (action: TestAction, label: string, className: string) =>
    'href' in action ? (
      <Link href={action.href} className={className}>
        {label}
      </Link>
    ) : (
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() => onStart(action.topics, action.minutes)}
      >
        {label}
      </button>
    );

  return (
    <div>
      <header className="band full-bleed -mt-8 lg:-mt-12">
        <div className="grid items-center gap-8 py-9 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-12 md:py-12">
          <div>
            <h1 className="text-4xl font-bold leading-tight md:text-5xl">{say(main.title)}</h1>
            {main.lines.map((l) => (
              <p key={l.en} className="mt-3 max-w-[48ch] text-lg">
                {say(l)}
              </p>
            ))}
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
              {go(
                main.action,
                main.kind === 'not_yet'
                  ? he
                    ? 'לתרגול'
                    : 'To practice'
                  : he
                    ? 'להתחיל את המבחן'
                    : 'Start the test',
                button,
              )}
              {main.practise ? (
                <Link
                  href={main.practise}
                  className="inline-flex min-h-11 items-center font-bold underline underline-offset-4"
                >
                  {he ? 'לתרגל קודם' : 'Practise first'}
                </Link>
              ) : null}
            </div>
            {busy ? (
              <p role="status" className="mt-4 flex items-center gap-2 text-lg">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                {he
                  ? 'כותבים ובודקים את השאלות. זה יכול לקחת עד דקה.'
                  : 'Writing and checking the questions. This can take up to a minute.'}
              </p>
            ) : null}
            {error ? (
              <p
                role="alert"
                className="mt-4 rounded-md bg-card px-4 py-3 font-semibold text-destructive"
              >
                {error}
              </p>
            ) : null}
          </div>
          {main.topics.length > 0 ? (
            <ul className="rows text-foreground">
              {main.topics.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-4 border-t border-border py-3.5"
                >
                  <span className="text-lg font-bold" dir="auto">
                    {say(t.name)}
                  </span>
                  <AnswerDots recent={t.recent} he={he} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </header>

      <div className="mt-10 grid items-start gap-12 lg:grid-cols-2 lg:gap-16">
        {steps.length > 0 ? (
          <section>
            <h2 className="mb-3 text-2xl font-bold">
              {he ? 'הדרך עד המבחן הגדול' : 'The way to the big exam'}
            </h2>
            <ul className="rows">
              {steps.map((s) => (
                <li key={s.title.en} className="border-t border-border py-4">
                  <h3 className="text-lg font-bold">{say(s.title)}</h3>
                  <p className="text-muted-foreground">{say(s.note)}</p>
                  {s.ready > 0 ? (
                    <div className="mt-2 h-2 rounded-full bg-primary/20" aria-hidden>
                      <div
                        className="h-2 rounded-full bg-primary"
                        style={{ width: `${s.total ? (100 * s.ready) / s.total : 0}%` }}
                      />
                    </div>
                  ) : null}
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4">
                    <span className="text-muted-foreground">
                      {s.ready === 0
                        ? null
                        : he
                          ? `${s.ready} מתוך ${s.total} נושאים הולכים טוב`
                          : `${s.ready} of ${s.total} topics are going well`}
                    </span>
                    {go(
                      s.action,
                      s.early ? (he ? 'לנסות בכל זאת' : 'Try it anyway') : he ? 'להתחיל' : 'Start',
                      'text-link inline-flex min-h-11 items-center disabled:opacity-60',
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section>
          <h2 className="mb-3 text-2xl font-bold">{he ? 'מבחנים קודמים' : 'Past tests'}</h2>
          {past.length > 0 ? (
            <>
              <ul className="rows">
                {past.map((t) => (
                  <li key={t.id} className="border-t border-border py-3.5">
                    <div className="flex items-baseline justify-between gap-4">
                      <Link
                        href={`/app/tests/${t.id}`}
                        className="text-lg font-bold hover:underline"
                      >
                        {say(t.title)}
                      </Link>
                      {t.score != null ? (
                        <span className="text-lg font-bold tabular-nums">{t.score}</span>
                      ) : (
                        <span className="text-muted-foreground">
                          {he ? 'עוד נבדק' : 'Being checked'}
                        </span>
                      )}
                    </div>
                    <p className="text-muted-foreground">
                      {new Date(t.at).toLocaleDateString(he ? 'he-IL' : 'en-GB', {
                        day: 'numeric',
                        month: 'long',
                        timeZone: 'Asia/Jerusalem',
                      })}
                      {t.fix.length > 0
                        ? `. ${he ? 'לחזק' : 'To work on'}: ${t.fix.map(say).join(', ')}`
                        : null}
                    </p>
                  </li>
                ))}
              </ul>
              <p className="mt-4">
                <Link href="/app/tests" className="text-link">
                  {he ? 'כל המבחנים והמשוב' : 'All tests and feedback'}
                </Link>
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">
              {he
                ? 'עוד אין. התשובות והמשוב יישמרו כאן.'
                : 'None yet. Your answers and feedback will be kept here.'}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
