'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DueField } from '@/components/due-field';
import { MarkdownMath } from '@/components/markdown-math';
import { Pick } from '@/components/teacher-task-form';
import { TestOptions, TestQuestionText } from '@/components/test-question';
import {
  questionPoints,
  testPoints,
  type Suggestion,
  type TestQuestion,
  type TestState,
} from '@/lib/teacher-test';
import type { StudentSheet, TeacherTest } from '@/lib/teacher-tests';
import { when } from '@/lib/teacher-text';
import { useI18n } from '@/providers/i18n-provider';

const STATE: Record<TestState, { he: string; en: string }> = {
  new: { he: 'עוד לא התחיל', en: 'Not started' },
  working: { he: 'באמצע', en: 'Working on it' },
  sent: { he: 'לבדיקה', en: 'To check' },
  checked: { he: 'נבדק', en: 'Checked' },
  released: { he: 'שוחרר', en: 'Released' },
};
const handedIn = (s: StudentSheet) => ['sent', 'checked', 'released'].includes(s.state);
const RETRY_MS = 6000;

export function TeacherTestCheck({ test, start }: { test: TeacherTest; start: string | null }) {
  const he = useI18n().locale === 'he';
  const router = useRouter();
  const api = `/api/educator/tests/${test.id}`;
  const post = async (body: object) => {
    const res = await fetch(api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    return {
      status: res?.status ?? 0,
      data: (await res?.json().catch(() => null)) as Record<string, unknown> | null,
    };
  };
  const first =
    test.students.find((s) => s.studentId === start && handedIn(s)) ??
    test.students.find((s) => s.state === 'sent') ??
    test.students.find(handedIn);
  const [current, setCurrent] = useState(first?.studentId ?? null);
  const student = test.students.find((s) => s.studentId === current) ?? null;

  const [fresh, setFresh] = useState<Record<string, Suggestion>>({});
  const suggestion = (s: StudentSheet, q: TestQuestion) =>
    fresh[`${s.studentId} ${q.id}`] ?? s.suggestions[q.id];

  // Asks for suggestions one at a time: the student on the screen first, then the rest.
  const wanted = useRef(current);
  wanted.current = current;
  const running = useRef(false);
  const [stopped, setStopped] = useState(false);
  const missing = useMemo(
    () =>
      test.students
        .filter((s) => s.state === 'sent')
        .flatMap((s) => s.questions.map((q) => ({ s, q })))
        .filter(({ s, q }) => !s.suggestions[q.id]),
    [test.students],
  );
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const queue = useRef<typeof missing>([]);
  const suggest = async (list: typeof missing) => {
    const left = queue.current;
    for (const one of list) {
      if (!left.some((x) => x.s.studentId === one.s.studentId && x.q.id === one.q.id)) {
        left.push(one);
      }
    }
    if (running.current) return;
    running.current = true;
    setStopped(false);
    let refused = 0;
    while (left.length > 0 && alive.current) {
      const at = Math.max(
        0,
        left.findIndex(({ s }) => s.studentId === wanted.current),
      );
      const { s, q } = left[at]!;
      const { status, data } = await post({
        action: 'suggest',
        student_id: s.studentId,
        question_id: q.id,
      });
      const got = data?.suggestion as Suggestion | undefined;
      if (got) {
        refused = 0;
        left.splice(at, 1);
        setFresh((f) => ({ ...f, [`${s.studentId} ${q.id}`]: got }));
      } else if (status === 404) {
        left.splice(at, 1);
      } else if (++refused >= 3) {
        setStopped(true);
        break;
      } else {
        await new Promise((done) => setTimeout(done, RETRY_MS));
      }
    }
    running.current = false;
  };
  useEffect(() => {
    if (missing.length > 0) void suggest(missing);
    // Starts again only when the list from the server changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing]);

  const [edits, setEdits] = useState<Record<string, { points?: string; note?: string }>>({});
  const mark = (s: StudentSheet, q: TestQuestion) => {
    const edit = s.state === 'released' ? undefined : edits[`${s.studentId} ${q.id}`];
    const own = s.marks?.[q.id];
    const hint = suggestion(s, q);
    const offered = hint && !hint.failed ? hint : null;
    return {
      points: edit?.points ?? String(own?.points ?? offered?.points ?? ''),
      note: edit?.note ?? own?.note ?? offered?.next ?? '',
    };
  };
  const valid = (points: string, q: TestQuestion) =>
    points.trim() !== '' && Number(points) >= 0 && Number(points) <= questionPoints(q);

  /** Checked, and then changed on this page. A release would send what was saved. */
  const unsaved = test.students.filter(
    (s) =>
      s.state === 'checked' &&
      s.questions.some((q) => {
        const now = mark(s, q);
        const own = s.marks?.[q.id];
        return (
          now.points.trim() === '' ||
          Number(now.points) !== own?.points ||
          now.note.trim() !== own.note
        );
      }),
  );

  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'released'>('idle');
  const top = useRef<HTMLDivElement>(null);
  const approve = async (s: StudentSheet) => {
    setState('busy');
    const { status } = await post({
      action: 'marks',
      student_id: s.studentId,
      marks: Object.fromEntries(
        s.questions.map((q) => {
          const m = mark(s, q);
          return [q.id, { points: Number(m.points), note: m.note }];
        }),
      ),
    });
    if (status !== 200) return setState('failed');
    setState('idle');
    const next = test.students.find((x) => x.state === 'sent' && x.studentId !== s.studentId);
    if (next) setCurrent(next.studentId);
    top.current?.scrollIntoView();
    router.refresh();
  };
  const release = async () => {
    setState('busy');
    const { status } = await post({ action: 'release' });
    setState(status === 200 ? 'released' : 'failed');
    router.refresh();
  };

  const count = (...states: TestState[]) =>
    test.students.filter((s) => states.includes(s.state)).length;
  const notIn = count('new', 'working');
  const checked = count('checked');

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/educator/tests" className="text-link">
        {he ? 'כל המבחנים' : 'All tests'}
      </Link>
      <h1 className="mt-4 break-words text-4xl font-bold leading-tight" dir="auto">
        {test.title}
      </h1>
      <p className="mt-2 text-lg text-muted-foreground">
        {he
          ? `${test.minutes} דקות. ${test.students.length - notIn} מתוך ${test.students.length} הגישו.`
          : `${test.minutes} minutes. ${test.students.length - notIn} of ${test.students.length} handed in.`}
      </p>

      <div
        ref={top}
        className="mt-6 flex scroll-mt-20 flex-wrap gap-2"
        role="group"
        aria-label={he ? 'תלמידים' : 'Students'}
      >
        {test.students.map((s) =>
          handedIn(s) ? (
            <Pick
              key={s.studentId}
              on={s.studentId === current}
              onClick={() => {
                setCurrent(s.studentId);
                setState('idle');
              }}
            >
              <bdi>{s.name}</bdi>, {STATE[s.state][he ? 'he' : 'en']}
            </Pick>
          ) : (
            <span
              key={s.studentId}
              className="inline-flex min-h-11 items-center px-3 text-muted-foreground"
            >
              <span>
                <bdi>{s.name}</bdi>, {STATE[s.state][he ? 'he' : 'en']}
              </span>
            </span>
          ),
        )}
      </div>

      {student ? (
        <section key={student.studentId} className="mt-6">
          <ol className="space-y-6">
            {student.questions.map((q, i) => (
              <li key={q.id} className="rounded-lg bg-card p-5">
                <TestQuestionText
                  n={i + 1}
                  q={q}
                  he={he}
                  after={(label) => {
                    if (q.options) {
                      return (
                        <>
                          <TestOptions
                            options={q.options}
                            name={q.id}
                            he={he}
                            chosen={student.answers[q.id]?.[label]}
                            correct={q.correct}
                          />
                          {student.answers[q.id]?.[label] ? null : (
                            <p className="mt-2">{he ? 'לא נבחרה תשובה' : 'No answer was chosen'}</p>
                          )}
                        </>
                      );
                    }
                    const text = student.answers[q.id]?.[label]?.trim();
                    return (
                      <div className="mt-2 rounded-md bg-background p-3">
                        <span className="text-sm text-muted-foreground">
                          {he ? 'תשובת התלמיד' : 'The student’s answer'}
                        </span>
                        <div dir="auto">
                          {text ? (
                            // Two spaces before a line end keep the student's own lines apart.
                            <MarkdownMath>{text.replace(/\n/g, '  \n')}</MarkdownMath>
                          ) : he ? (
                            'לא נענה'
                          ) : (
                            'Not answered'
                          )}
                        </div>
                      </div>
                    );
                  }}
                />
                <details className="mt-3">
                  <summary className="min-h-11 cursor-pointer py-2 font-bold">
                    {he ? 'פתרון וחלוקת הנקודות' : 'Solution and points'}
                  </summary>
                  <div dir="auto">
                    <MarkdownMath>{q.solution}</MarkdownMath>
                    {q.rubric ? <MarkdownMath className="mt-3">{q.rubric}</MarkdownMath> : null}
                  </div>
                </details>
                <Hint
                  he={he}
                  max={questionPoints(q)}
                  hint={suggestion(student, q)}
                  waiting={student.state === 'sent' && !stopped}
                  onRetry={() => void suggest([{ s: student, q }])}
                />
                <MyMark
                  he={he}
                  id={`${student.studentId}-${q.id}`}
                  max={questionPoints(q)}
                  value={mark(student, q)}
                  valid={valid(mark(student, q).points, q)}
                  locked={student.state === 'released'}
                  onChange={(patch) =>
                    setEdits((e) => {
                      const key = `${student.studentId} ${q.id}`;
                      return { ...e, [key]: { ...e[key], ...patch } };
                    })
                  }
                />
              </li>
            ))}
          </ol>
          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2">
            {student.state === 'released' ? (
              <Link
                href={`/educator/students/${student.studentId}?tab=tests&attempt=${student.attemptId}`}
                className="text-link min-h-11 py-2"
              >
                {he
                  ? 'הציון שוחרר. לתקן אותו בדף התלמיד'
                  : 'Released. Correct it on the student’s page'}
              </Link>
            ) : (
              <button
                type="button"
                disabled={
                  state === 'busy' ||
                  student.questions.some((q) => !valid(mark(student, q).points, q))
                }
                onClick={() => void approve(student)}
                className="min-h-12 rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground disabled:opacity-60"
              >
                {student.state === 'checked'
                  ? he
                    ? 'לשמור את השינוי'
                    : 'Save the change'
                  : count('sent') > 1
                    ? he
                      ? 'לאשר ולעבור לתלמיד הבא'
                      : 'Approve and go to the next student'
                    : he
                      ? 'לאשר את הבדיקה'
                      : 'Approve'}
              </button>
            )}
            <strong>
              {he ? 'סך הכול' : 'Total'}{' '}
              {student.questions.reduce(
                (sum, q) => sum + (Number(mark(student, q).points) || 0),
                0,
              )}{' '}
              {he ? 'מתוך' : 'of'} {testPoints(student.questions)}
            </strong>
            <Link
              href={`/educator/tasks/new?${new URLSearchParams({
                students: student.studentId,
                concept: weakest(student, (q) => Number(mark(student, q).points) || 0) ?? '',
              })}`}
              className="text-link min-h-11 py-2"
            >
              {he ? 'לתת משימה בעקבות המבחן' : 'Give a task after this test'}
            </Link>
          </div>
        </section>
      ) : (
        <p className="mt-6 text-lg">
          {he
            ? 'עוד אין הגשות. התשובות יופיעו כאן אחרי שתלמיד יגיש, או כשהזמן שלו ייגמר.'
            : 'Nothing was handed in yet. Answers show up here once a student hands in, or when their time ends.'}
        </p>
      )}

      <div className="mt-8 border-t border-border pt-6">
        <button
          type="button"
          disabled={checked === 0 || unsaved.length > 0 || state === 'busy'}
          onClick={() => void release()}
          className="min-h-12 rounded-md bg-mark px-6 text-lg font-bold text-mark-foreground disabled:opacity-60"
        >
          {checked > 0
            ? he
              ? checked === 1
                ? 'לשחרר ציון אחד'
                : `לשחרר ${checked} ציונים`
              : `Release ${checked} ${checked === 1 ? 'result' : 'results'}`
            : he
              ? 'לשחרר ציונים'
              : 'Release results'}
        </button>
        {unsaved.length > 0 ? (
          <p className="mt-2 font-semibold" role="status">
            {he ? 'יש שינוי שלא נשמר אצל ' : 'There is an unsaved change for '}
            <bdi>{unsaved.map((s) => s.name).join(', ')}</bdi>
            {he ? '. שומרים אותו, ואז משחררים.' : '. Save it first, then release.'}
          </p>
        ) : null}
        <p className="mt-2" role="status">
          {state === 'failed'
            ? he
              ? 'זה לא הצליח. אפשר לנסות שוב.'
              : 'That did not work. Please try again.'
            : state === 'released'
              ? he
                ? 'הציונים, ההערות והפתרונות נשלחו לתלמידים.'
                : 'Points, notes and solutions were sent to the students.'
              : he
                ? 'התלמידים לא רואים ציון לפני שמשחררים. עם הציון הם מקבלים גם את הפתרונות.'
                : 'Students see no result until you release it. They get the solutions with it.'}
          {notIn > 0 && checked > 0
            ? he
              ? ` עוד ${notIn} לא הגישו, ומי שמקבל ציון יכול להראות להם את הפתרונות.`
              : ` ${notIn} have not handed in yet, and others could show them the solutions.`
            : ''}
        </p>
      </div>

      {notIn > 0 ? (
        <Due he={he} dueAt={test.dueAt} save={(due_at) => post({ action: 'due', due_at })} />
      ) : null}
      <TakeBack he={he} api={api} />
    </div>
  );
}

/** The topic with the smallest share of its points. */
function weakest(s: StudentSheet, points: (q: TestQuestion) => number): string | null {
  const share = (q: TestQuestion) => points(q) / Math.max(1, questionPoints(q));
  return s.questions.filter((q) => q.topic).sort((a, b) => share(a) - share(b))[0]?.topic ?? null;
}

function Hint({
  he,
  max,
  hint,
  waiting,
  onRetry,
}: {
  he: boolean;
  max: number;
  hint: Suggestion | undefined;
  waiting: boolean;
  onRetry: () => void;
}) {
  if (!hint || hint.failed) {
    if (!hint && waiting) {
      return (
        <p className="mt-3 text-muted-foreground" role="status">
          {he ? 'מכין הצעה לניקוד…' : 'Preparing a suggestion…'}
        </p>
      );
    }
    return (
      <p className="mt-3">
        {he
          ? 'אין הצעה לניקוד לשאלה הזו. אפשר לנקד לבד. '
          : 'There is no suggestion for this question. You can mark it yourself. '}
        <button type="button" className="text-link min-h-11" onClick={onRetry}>
          {he ? 'לבקש הצעה' : 'Ask for a suggestion'}
        </button>
      </p>
    );
  }
  const lines = [
    [he ? 'מה טוב' : 'What is good', hint.good],
    [he ? 'מה חסר' : 'What is missing', hint.missing],
    [he ? 'למה ירדו נקודות' : 'Why points were taken off', hint.why],
  ].filter(([, text]) => text);
  return (
    <div className="mt-3 rounded-md bg-surface-2 p-4">
      <strong>
        {he ? `הצעה לבדיקה: ${hint.points} מתוך ${max}` : `Suggestion: ${hint.points} of ${max}`}
      </strong>
      {hint.parts ? (
        <span className="ms-3">
          ({hint.parts.map((p) => `${p.label}: ${p.points}`).join(', ')})
        </span>
      ) : null}
      {lines.map(([label, text]) => (
        <div key={label} dir="auto" className="mt-1">
          <span className="text-sm text-muted-foreground">{label}</span>
          <MarkdownMath>{text!}</MarkdownMath>
        </div>
      ))}
      <p className="mt-2 text-sm text-muted-foreground">
        {he
          ? 'ההצעה אוטומטית ויכולה לטעות. הציון הוא מה שכתוב למטה.'
          : 'This is automatic and can be wrong. The result is what you write below.'}
      </p>
    </div>
  );
}

function MyMark({
  he,
  id,
  max,
  value,
  valid,
  locked,
  onChange,
}: {
  he: boolean;
  id: string;
  max: number;
  value: { points: string; note: string };
  valid: boolean;
  locked: boolean;
  onChange: (patch: { points?: string; note?: string }) => void;
}) {
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={`points-${id}`} className="font-bold">
          {he ? 'הניקוד שלי' : 'My points'}
        </label>
        <input
          id={`points-${id}`}
          type="number"
          min={0}
          max={max}
          step="0.5"
          disabled={locked}
          value={value.points}
          aria-invalid={value.points !== '' && !valid}
          onChange={(e) => onChange({ points: e.target.value })}
          className="min-h-11 w-24 rounded-md border border-border-bright bg-card px-3"
        />
        <span>{he ? `מתוך ${max}` : `of ${max}`}</span>
      </div>
      <label htmlFor={`note-${id}`} className="mt-3 block font-bold">
        {he ? 'הערה לתלמיד' : 'Note to the student'}
      </label>
      <textarea
        id={`note-${id}`}
        dir="auto"
        rows={2}
        maxLength={4000}
        disabled={locked}
        value={value.note}
        onChange={(e) => onChange({ note: e.target.value })}
        className="mt-1 block w-full rounded-md border border-border-bright bg-card px-3 py-2"
      />
    </div>
  );
}

function Due({
  he,
  dueAt,
  save,
}: {
  he: boolean;
  dueAt: string | null;
  save: (iso: string | null) => Promise<{ status: number }>;
}) {
  const router = useRouter();
  const [due, setDue] = useState(dueAt);
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  return (
    <form
      className="mt-8"
      onSubmit={(e) => {
        e.preventDefault();
        setState('busy');
        void save(due).then(({ status }) => {
          setState(status === 200 ? 'idle' : 'failed');
          router.refresh();
        });
      }}
    >
      <label htmlFor="due" className="font-bold">
        {he ? 'אפשר להתחיל עד' : 'Can be started until'}
      </label>
      <p className="text-muted-foreground">
        {dueAt ? when(dueAt, he) : he ? 'בלי הגבלה' : 'No limit'}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-4">
        <DueField
          id="due"
          value={due}
          onChange={setDue}
          className="min-h-11 rounded-md border border-border-bright bg-card px-3"
        />
        <button
          type="submit"
          disabled={state === 'busy' || due === dueAt}
          className="text-link min-h-11 disabled:opacity-60"
        >
          {he ? 'לשנות את המועד' : 'Change the date'}
        </button>
        {state === 'failed' ? (
          <span role="alert" className="font-semibold text-destructive">
            {he ? 'המועד לא נשמר. אפשר לנסות שוב.' : 'That was not saved. Please try again.'}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function TakeBack({ he, api }: { he: boolean; api: string }) {
  const router = useRouter();
  const [state, setState] = useState<'no' | 'confirm' | 'busy' | 'failed'>('no');
  return (
    <div className="mt-8">
      <button
        type="button"
        disabled={state === 'busy'}
        onClick={() => {
          if (state !== 'confirm') return setState('confirm');
          setState('busy');
          void fetch(api, { method: 'DELETE' }).then(
            (r) => {
              if (!r.ok) return setState('failed');
              router.push('/educator/tests');
              router.refresh();
            },
            () => setState('failed'),
          );
        }}
        className="min-h-11 text-start font-bold text-destructive underline underline-offset-4"
      >
        {state === 'confirm' || state === 'busy'
          ? he
            ? 'כן, לבטל לכולם. תשובות שלא שוחררו ייעלמו, ציונים ששוחררו יישארו'
            : 'Yes, take it back. Unreleased answers disappear, released results stay'
          : he
            ? 'לבטל את המבחן'
            : 'Take the test back'}
      </button>
      {state === 'failed' ? (
        <p role="alert" className="font-semibold text-destructive">
          {he ? 'הביטול לא הצליח. אפשר לנסות שוב.' : 'That did not work. Please try again.'}
        </p>
      ) : null}
    </div>
  );
}
