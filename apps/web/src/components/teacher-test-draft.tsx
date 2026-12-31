'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DueField } from '@/components/due-field';
import { MarkdownMath } from '@/components/markdown-math';
import { Pick } from '@/components/teacher-task-form';
import { TestQuestionText } from '@/components/test-question';
import {
  MAX_QUESTIONS,
  partLabel,
  questionProblem,
  testPoints,
  type TestQuestion,
} from '@/lib/teacher-test';
import type { Sheets, TeacherTest } from '@/lib/teacher-tests';
import { useI18n } from '@/providers/i18n-provider';

const field = 'mt-1 block min-h-11 w-full rounded-md border border-border-bright bg-card px-3 py-2';
const SAVE_AFTER_MS = 1500;

export function TeacherTestDraft({ test, fill }: { test: TeacherTest; fill: boolean }) {
  const he = useI18n().locale === 'he';
  const router = useRouter();
  const { setup } = test;
  const api = `/api/educator/tests/${test.id}`;
  const [head, setHead] = useState({
    title: test.title,
    note: test.note ?? '',
    minutes: test.minutes,
    due_at: test.dueAt,
  });
  const [sheets, setSheets] = useState<Sheets>({
    shared: test.shared,
    own: setup.perStudent
      ? Object.fromEntries(test.students.map((s) => [s.studentId, s.questions]))
      : {},
  });
  const [student, setStudent] = useState(setup.perStudent ? test.students[0]!.studentId : null);
  const [writing, setWriting] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState<'yes' | 'waiting' | 'failed'>('yes');
  const [sending, setSending] = useState<'no' | 'busy' | 'failed'>('no');
  const [removing, setRemoving] = useState<'no' | 'confirm' | 'failed'>('no');

  const questions = student ? (sheets.own[student] ?? []) : sheets.shared;
  const change = useCallback(
    (of: string | null, next: (qs: TestQuestion[]) => TestQuestion[]) =>
      setSheets((s) =>
        of
          ? { ...s, own: { ...s.own, [of]: next(s.own[of] ?? []) } }
          : { ...s, shared: next(s.shared) },
      ),
    [],
  );

  // Saves one after the other, so an older draft never lands on a newer one.
  const content = JSON.stringify({ ...head, ...sheets });
  const latest = useRef(content);
  const stored = useRef(content);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  latest.current = content;
  const save = useCallback(() => {
    queue.current = queue.current.then(async () => {
      const body = latest.current;
      if (body === stored.current) return true;
      const res = await fetch(api, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
      }).catch(() => null);
      if (res?.ok) stored.current = body;
      setSaved(!res?.ok ? 'failed' : latest.current === body ? 'yes' : 'waiting');
      return Boolean(res?.ok);
    });
    return queue.current;
  }, [api]);
  useEffect(() => {
    if (content === stored.current) return;
    setSaved('waiting');
    const timer = setTimeout(() => void save(), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [content, save]);

  const post = async (body: object) => {
    const res = await fetch(api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    return res?.ok
      ? ((await res.json().catch(() => null)) as Record<string, unknown> | null)
      : null;
  };

  const verify = (of: string | null, q: TestQuestion) =>
    post({ action: 'verify', question: q }).then((r) => {
      if (typeof r?.checked !== 'boolean') return;
      change(of, (qs) =>
        // An edited question is not the one that was checked.
        qs.map((x) => (x === q ? { ...x, checked: r.checked as boolean } : x)),
      );
    });
  // A check that was cut short, by a reload for example, starts again once.
  const rechecked = useRef(false);
  useEffect(() => {
    if (rechecked.current) return;
    rechecked.current = true;
    void (async () => {
      const lists = setup.perStudent
        ? Object.entries(sheets.own)
        : [[null, sheets.shared] as const];
      for (const [of, qs] of lists) {
        for (const q of qs) if (q.source === 'ai' && q.checked === null) await verify(of, q);
      }
    })();
    // Runs once, on what the draft held when it was opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const away = useRef<Array<{ id: string; stem: string }>>([]);
  /** One more question, or one in the place of `instead`. */
  const write = async (have: TestQuestion[], instead?: TestQuestion) => {
    setFailed(false);
    if (instead) away.current.push({ id: instead.id, stem: instead.stem.slice(0, 300) });
    const known = [
      ...away.current,
      ...have.map((q) => ({ id: q.id, stem: q.stem.slice(0, 300) })),
    ].slice(-60);
    const made = await post({ action: 'question', student_id: student, known });
    const q = made?.question as TestQuestion | undefined;
    if (!q) {
      setFailed(true);
      return null;
    }
    change(student, (qs) => (instead ? qs.map((x) => (x.id === instead.id ? q : x)) : [...qs, q]));
    if (q.source === 'ai') {
      // The teacher can read on while the solution is checked.
      void verify(student, q);
    }
    return q;
  };
  const one = async (instead?: TestQuestion) => {
    setWriting(instead?.id ?? 'new');
    await write(questions, instead);
    setWriting(null);
  };

  const filled = useRef(false);
  useEffect(() => {
    if (!fill || filled.current) return;
    filled.current = true;
    window.history.replaceState(null, '', `/educator/tests/${test.id}`);
    if (setup.perStudent) return;
    void (async () => {
      const have = [...test.shared];
      while (have.length < setup.wanted) {
        setWriting('new');
        const q = await write(have);
        if (!q) break;
        have.push(q);
      }
      setWriting(null);
    })();
    // Runs once, for a draft that was just made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const everySheet = setup.perStudent
    ? test.students.map((s) => sheets.own[s.studentId] ?? [])
    : [sheets.shared];
  const unready = everySheet.filter((qs) => qs.length === 0 || qs.some(questionProblem)).length;
  const send = async () => {
    setSending('busy');
    const ok = (await save()) && (await post({ action: 'send' }));
    if (!ok) return setSending('failed');
    router.refresh();
  };
  const remove = async () => {
    if (removing !== 'confirm') return setRemoving('confirm');
    const res = await fetch(api, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) return setRemoving('failed');
    router.push('/educator/tests');
    router.refresh();
  };
  const names = test.students.map((s) => s.name).join(', ');

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/educator/tests" className="text-link">
        {he ? 'כל המבחנים' : 'All tests'}
      </Link>
      <h1 className="mt-4 text-4xl font-bold">{he ? 'טיוטה של מבחן' : 'Draft of a test'}</h1>
      <p className="mt-2 text-muted-foreground">
        {he ? 'למי: ' : 'For: '}
        <bdi>{names}</bdi>
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <label className="font-bold sm:col-span-2">
          {he ? 'שם המבחן' : 'Name of the test'}
          <input
            dir="auto"
            maxLength={200}
            value={head.title}
            onChange={(e) => setHead({ ...head, title: e.target.value })}
            className={`${field} font-normal`}
          />
        </label>
        <label className="font-bold">
          {he ? 'כמה דקות' : 'Minutes'}
          <input
            type="number"
            min={5}
            max={240}
            value={head.minutes || ''}
            onChange={(e) => setHead({ ...head, minutes: Math.round(Number(e.target.value)) })}
            className={`${field} font-normal`}
          />
        </label>
        <div>
          <label htmlFor="due" className="font-bold">
            {he ? 'אפשר להתחיל עד (לא חובה)' : 'Can be started until (optional)'}
          </label>
          <DueField
            id="due"
            value={head.due_at}
            onChange={(due_at) => setHead((h) => ({ ...h, due_at }))}
            className={field}
          />
        </div>
        <label className="font-bold sm:col-span-2">
          {he ? 'כמה מילים לתלמידים (לא חובה)' : 'A few words for the students (optional)'}
          <textarea
            dir="auto"
            rows={2}
            maxLength={2000}
            value={head.note}
            onChange={(e) => setHead({ ...head, note: e.target.value })}
            className={`${field} font-normal`}
          />
        </label>
      </div>

      {setup.perStudent ? (
        <div
          className="mt-8 flex flex-wrap gap-2"
          role="group"
          aria-label={he ? 'תלמיד' : 'Student'}
        >
          {test.students.map((s) => (
            <Pick
              key={s.studentId}
              on={s.studentId === student}
              onClick={() => {
                setStudent(s.studentId);
                setEditing(null);
                setFailed(false);
              }}
            >
              <bdi>{s.name}</bdi>
              {(sheets.own[s.studentId] ?? []).length === 0
                ? he
                  ? ' (עוד אין שאלות)'
                  : ' (no questions yet)'
                : ''}
            </Pick>
          ))}
        </div>
      ) : null}

      <p className="mt-8 text-lg" aria-live="polite">
        {he
          ? `${questions.length === 1 ? 'שאלה אחת' : `${questions.length} שאלות`}, ${testPoints(questions)} נקודות.`
          : `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}, ${testPoints(questions)} points.`}{' '}
        {writing === 'new'
          ? he
            ? 'כותב עוד שאלה, זה יכול לקחת עד דקה…'
            : 'Writing another question, this can take up to a minute…'
          : ''}
      </p>

      <ol className="mt-4 space-y-6">
        {questions.map((q, i) => (
          <li key={q.id} className="rounded-lg bg-card p-5">
            {editing === q.id ? (
              <EditQuestion
                q={q}
                he={he}
                lang={setup.lang}
                onChange={(next) =>
                  change(student, (qs) => qs.map((x) => (x.id === q.id ? next : x)))
                }
                onClose={() => setEditing(null)}
              />
            ) : (
              <>
                <TestQuestionText n={i + 1} q={q} he={he} />
                <Origin q={q} he={he} />
                {q.solution.trim() ? (
                  <details className="mt-3">
                    <summary className="min-h-11 cursor-pointer py-2 font-bold">
                      {he ? 'פתרון וחלוקת הנקודות' : 'Solution and points'}
                    </summary>
                    <div dir="auto">
                      <MarkdownMath>{q.solution}</MarkdownMath>
                      {q.rubric ? <MarkdownMath className="mt-3">{q.rubric}</MarkdownMath> : null}
                    </div>
                  </details>
                ) : null}
                <Problem q={q} he={he} />
              </>
            )}
            <div className="mt-3 flex flex-wrap gap-x-5">
              {editing === q.id ? null : (
                <>
                  <button
                    type="button"
                    className="text-link min-h-11"
                    onClick={() => setEditing(q.id)}
                  >
                    {he ? 'לערוך' : 'Edit'}
                  </button>
                  <button
                    type="button"
                    className="text-link min-h-11 disabled:opacity-60"
                    disabled={writing !== null}
                    onClick={() => void one(q)}
                  >
                    {writing === q.id
                      ? he
                        ? 'מחליף, עד דקה…'
                        : 'Swapping, up to a minute…'
                      : he
                        ? 'להחליף שאלה'
                        : 'Swap'}
                  </button>
                </>
              )}
              <button
                type="button"
                className="min-h-11 text-destructive underline underline-offset-4"
                onClick={() => {
                  away.current.push({ id: q.id, stem: q.stem.slice(0, 300) });
                  setEditing(null);
                  change(student, (qs) => qs.filter((x) => x.id !== q.id));
                }}
              >
                {he ? 'למחוק' : 'Delete'}
              </button>
            </div>
          </li>
        ))}
      </ol>

      {failed ? (
        <p role="alert" className="mt-4 font-semibold text-destructive">
          {he
            ? 'לא הצלחנו להביא שאלה חדשה כרגע. אפשר לנסות שוב בעוד דקה, או לכתוב שאלה לבד.'
            : 'We could not get a new question right now. Try again in a minute, or write one yourself.'}
        </p>
      ) : null}
      {questions.length < MAX_QUESTIONS ? (
        <div className="mt-4 flex flex-wrap gap-x-6">
          <button
            type="button"
            className="text-link min-h-11 disabled:opacity-60"
            disabled={writing !== null}
            onClick={() => void one()}
          >
            {he ? 'להוסיף שאלה' : 'Add a question'}
          </button>
          <button
            type="button"
            className="text-link min-h-11"
            onClick={() => {
              const id = crypto.randomUUID();
              change(student, (qs) => [
                ...qs,
                {
                  id,
                  topic: setup.topics[0] ?? null,
                  stem: '',
                  parts: [{ label: partLabel(0, setup.lang), body: '', points: 20 }],
                  solution: '',
                  rubric: '',
                  source: 'own',
                  checked: null,
                },
              ]);
              setEditing(id);
            }}
          >
            {he ? 'לכתוב שאלה לבד' : 'Write one yourself'}
          </button>
        </div>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border pt-6">
        <button
          type="button"
          disabled={sending === 'busy' || writing !== null || unready > 0 || !head.title.trim()}
          onClick={() => void send()}
          className="min-h-12 rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground disabled:opacity-60"
        >
          {he
            ? test.students.length === 1
              ? 'לאשר ולשלוח לתלמיד אחד'
              : `לאשר ולשלוח ל-${test.students.length} תלמידים`
            : `Approve and send to ${test.students.length} ${test.students.length === 1 ? 'student' : 'students'}`}
        </button>
        <span
          role="status"
          className={
            saved === 'failed' ? 'font-semibold text-destructive' : 'text-muted-foreground'
          }
        >
          {saved === 'yes'
            ? he
              ? 'הטיוטה שמורה.'
              : 'The draft is saved.'
            : saved === 'waiting'
              ? he
                ? 'שומר…'
                : 'Saving…'
              : he
                ? 'הטיוטה לא נשמרה. כדאי לבדוק את החיבור ולשנות משהו כדי לנסות שוב.'
                : 'The draft was not saved. Check your connection.'}
        </span>
        {saved === 'failed' ? (
          <button type="button" className="text-link min-h-11" onClick={() => void save()}>
            {he ? 'לשמור שוב' : 'Save again'}
          </button>
        ) : null}
        <button
          type="button"
          className="min-h-11 font-bold text-destructive underline underline-offset-4 sm:ms-auto"
          onClick={() => void remove()}
        >
          {removing === 'confirm'
            ? he
              ? 'כן, למחוק את הטיוטה'
              : 'Yes, delete the draft'
            : he
              ? 'למחוק את הטיוטה'
              : 'Delete the draft'}
        </button>
      </div>
      {unready > 0 ? (
        <p className="mt-3">
          {setup.perStudent
            ? he
              ? `לשליחה חסר משהו אצל ${unready} מהתלמידים: שאלה, נקודות או פתרון.`
              : `Something is missing for ${unready} of the students: a question, points or a solution.`
            : he
              ? 'כדי לשלוח צריך לפחות שאלה אחת, ולכל שאלה נקודות ופתרון.'
              : 'To send, you need at least one question, with points and a solution for each.'}
        </p>
      ) : null}
      {sending === 'failed' || removing === 'failed' ? (
        <p role="alert" className="mt-3 font-semibold text-destructive">
          {he ? 'זה לא הצליח. אפשר לנסות שוב.' : 'That did not work. Please try again.'}
        </p>
      ) : null}
    </div>
  );
}

function Origin({ q, he }: { q: TestQuestion; he: boolean }) {
  if (q.source === 'own') return null;
  const text =
    q.source === 'site'
      ? he
        ? 'מהמאגר של האתר.'
        : 'From the site’s own questions.'
      : q.checked === true
        ? he
          ? 'נכתבה עכשיו. פתרון נוסף הגיע לאותה תוצאה, ועדיין כדאי לעבור עליה.'
          : 'Written now. A second solution reached the same result, but please read it through.'
        : q.checked === false
          ? he
            ? 'נכתבה עכשיו, ופתרון נוסף הגיע לתוצאה אחרת. חשוב לבדוק את הפתרון לפני ששולחים.'
            : 'Written now, and a second solution reached a different result. Check the solution before sending.'
          : he
            ? 'נכתבה עכשיו, והפתרון עוד לא נבדק. חשוב לעבור עליו לפני ששולחים.'
            : 'Written now, and the solution is not checked yet. Please go over it before sending.';
  const warn = q.source === 'ai' && q.checked !== true;
  return (
    <p className={`mt-3 text-sm ${warn ? 'font-semibold' : 'text-muted-foreground'}`}>{text}</p>
  );
}

function Problem({ q, he }: { q: TestQuestion; he: boolean }) {
  const problem = questionProblem(q);
  if (!problem) return null;
  const text = {
    text: he ? 'חסר הטקסט של השאלה או של סעיף.' : 'The question or one of its parts has no text.',
    points: he ? 'לכל סעיף צריך נקודות.' : 'Every part needs points.',
    solution: he
      ? 'חסר פתרון. לפיו האתר מציע נקודות כשבודקים.'
      : 'There is no solution. The site needs it to suggest points later.',
  }[problem];
  return <p className="mt-2 font-semibold text-destructive">{text}</p>;
}

function EditQuestion({
  q,
  he,
  lang,
  onChange,
  onClose,
}: {
  q: TestQuestion;
  he: boolean;
  lang: 'he' | 'en';
  onChange: (next: TestQuestion) => void;
  onClose: () => void;
}) {
  // What was checked is no longer what is written here.
  const set = (patch: Partial<TestQuestion>) =>
    onChange({ ...q, ...patch, source: 'own', checked: null });
  const area = (
    label: string,
    value: string,
    rows: number,
    max: number,
    write: (v: string) => void,
  ) => (
    <label className="block font-bold">
      {label}
      <textarea
        dir="auto"
        rows={rows}
        maxLength={max}
        value={value}
        onChange={(e) => write(e.target.value)}
        className={`${field} font-normal`}
      />
    </label>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {he ? 'נוסחאות כותבים בין סימני דולר: ' : 'Write formulas between dollar signs: '}
        <code dir="ltr">$x^2+1$</code>
      </p>
      {area(he ? 'השאלה' : 'The question', q.stem, 3, 6000, (stem) => set({ stem }))}
      {q.parts.map((p, i) => (
        <div key={p.label} className="grid gap-3 sm:grid-cols-[1fr_6rem]">
          {area(
            q.parts.length === 1
              ? he
                ? 'סעיף (לא חובה)'
                : 'Part (optional)'
              : `${he ? 'סעיף' : 'Part'} ${p.label}`,
            p.body,
            2,
            4000,
            (body) => set({ parts: q.parts.map((x, n) => (n === i ? { ...x, body } : x)) }),
          )}
          <label className="font-bold">
            {he ? 'נקודות' : 'Points'}
            <input
              type="number"
              min={1}
              max={100}
              value={p.points || ''}
              onChange={(e) =>
                set({
                  parts: q.parts.map((x, n) =>
                    n === i
                      ? { ...x, points: Math.min(100, Math.max(0, Number(e.target.value))) }
                      : x,
                  ),
                })
              }
              className={`${field} font-normal`}
            />
          </label>
        </div>
      ))}
      <div className="flex flex-wrap gap-x-5">
        {q.parts.length < 6 ? (
          <button
            type="button"
            className="text-link min-h-11"
            onClick={() =>
              set({
                parts: [
                  ...q.parts,
                  { label: partLabel(q.parts.length, lang), body: '', points: 5 },
                ],
              })
            }
          >
            {he ? 'להוסיף סעיף' : 'Add a part'}
          </button>
        ) : null}
        {q.parts.length > 1 ? (
          <button
            type="button"
            className="text-link min-h-11"
            onClick={() => set({ parts: q.parts.slice(0, -1) })}
          >
            {he ? 'להסיר את הסעיף האחרון' : 'Remove the last part'}
          </button>
        ) : null}
      </div>
      {area(he ? 'הפתרון' : 'The solution', q.solution, 5, 12_000, (solution) => set({ solution }))}
      {area(
        he ? 'על מה נותנים נקודות (לא חובה)' : 'What earns points (optional)',
        q.rubric,
        3,
        6000,
        (rubric) => set({ rubric }),
      )}
      <button
        type="button"
        onClick={onClose}
        className="min-h-11 rounded-md bg-primary px-5 font-bold text-primary-foreground"
      >
        {he ? 'סיימתי לערוך' : 'Done editing'}
      </button>
    </div>
  );
}
